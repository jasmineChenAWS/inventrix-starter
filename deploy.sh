#!/bin/bash
set -e

echo "=== Inventrix AWS Deployment Script ==="
echo ""

# Prompt for configuration
read -p "AWS Profile [default]: " AWS_PROFILE
AWS_PROFILE="${AWS_PROFILE:-default}"

read -p "AWS Region [ap-southeast-2]: " AWS_REGION
AWS_REGION="${AWS_REGION:-ap-southeast-2}"

AWS_OPTS="--profile $AWS_PROFILE --region $AWS_REGION"

read -p "Instance Type [t3.small]: " INSTANCE_TYPE
INSTANCE_TYPE="${INSTANCE_TYPE:-t3.small}"

read -p "Key Pair Name [inventrix-key]: " KEY_NAME
KEY_NAME="${KEY_NAME:-inventrix-key}"

read -p "Security Group Name [inventrix-sg]: " SECURITY_GROUP_NAME
SECURITY_GROUP_NAME="${SECURITY_GROUP_NAME:-inventrix-sg}"

read -p "Instance Name [inventrix-server]: " INSTANCE_NAME
INSTANCE_NAME="${INSTANCE_NAME:-inventrix-server}"

AMI_ID="resolve:ssm:/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64"

# IAM role for Bedrock access (no static credentials needed)
ROLE_NAME="inventrix-ec2-role"
INSTANCE_PROFILE_NAME="inventrix-ec2-profile"

# Display configuration
echo ""
echo "=== Deployment Configuration ==="
echo "AWS Profile:         $AWS_PROFILE"
echo "AWS Region:          $AWS_REGION"
echo "Instance Type:       $INSTANCE_TYPE"
echo "Key Pair Name:       $KEY_NAME"
echo "Security Group:      $SECURITY_GROUP_NAME"
echo "Instance Name:       $INSTANCE_NAME"
echo "AMI:                 Amazon Linux 2023 (latest)"
echo ""

# Confirm
read -p "Proceed with deployment? (yes/no): " CONFIRM
if [[ "$CONFIRM" != "yes" ]]; then
  echo "Deployment cancelled."
  exit 0
fi

echo ""

# Create security group
echo "Creating security group..."
if aws ec2 describe-security-groups $AWS_OPTS --group-names $SECURITY_GROUP_NAME &>/dev/null; then
  SG_ID=$(aws ec2 describe-security-groups $AWS_OPTS --group-names $SECURITY_GROUP_NAME --query 'SecurityGroups[0].GroupId' --output text)
  echo "Using existing security group: $SG_ID"
else
  SG_ID=$(aws ec2 create-security-group $AWS_OPTS \
    --group-name $SECURITY_GROUP_NAME \
    --description "Security group for Inventrix application" \
    --query 'GroupId' --output text)
  echo "Created security group: $SG_ID"
fi

# Add security group rules
echo "Configuring security group rules..."

# Prompt for SSH access CIDR — never default to 0.0.0.0/0
read -p "Your IP or CIDR for SSH access (e.g. 203.0.113.50/32): " SSH_CIDR
if [[ -z "$SSH_CIDR" ]]; then
  echo "ERROR: SSH CIDR is required. Use 'curl ifconfig.me' to find your IP, then append /32."
  exit 1
fi

aws ec2 authorize-security-group-ingress $AWS_OPTS --group-id $SG_ID --protocol tcp --port 22 --cidr "$SSH_CIDR" &>/dev/null || true
aws ec2 authorize-security-group-ingress $AWS_OPTS --group-id $SG_ID --protocol tcp --port 80 --cidr 0.0.0.0/0 &>/dev/null || true
aws ec2 authorize-security-group-ingress $AWS_OPTS --group-id $SG_ID --protocol tcp --port 443 --cidr 0.0.0.0/0 &>/dev/null || true
# NOTE: Port 3000 is intentionally NOT opened — nginx proxies all traffic
echo "Security group rules configured (SSH restricted to $SSH_CIDR)."

# Create key pair if it doesn't exist
if aws ec2 describe-key-pairs $AWS_OPTS --key-names $KEY_NAME &>/dev/null; then
  if [ ! -f "${KEY_NAME}.pem" ]; then
    echo "ERROR: Key pair '$KEY_NAME' exists in AWS but ${KEY_NAME}.pem not found locally."
    echo "Please provide the key file or delete the key pair in AWS and re-run."
    exit 1
  fi
  echo "Using existing key pair: $KEY_NAME"
else
  echo "Creating key pair..."
  aws ec2 create-key-pair $AWS_OPTS --key-name $KEY_NAME --query 'KeyMaterial' --output text > ${KEY_NAME}.pem
  chmod 400 ${KEY_NAME}.pem
  echo "Key pair saved to ${KEY_NAME}.pem"
fi

# User data script
USER_DATA=$(cat <<'EOF'
#!/bin/bash
yum update -y
yum groupinstall -y "Development Tools"
curl -fsSL https://rpm.nodesource.com/setup_22.x | bash -
yum install -y nodejs git nginx
npm install -g pnpm pm2
systemctl enable nginx
EOF
)

# Create IAM role for EC2 → Bedrock access (no static credentials)
echo "Setting up IAM instance role for Bedrock access..."
if ! aws iam get-role $AWS_OPTS --role-name $ROLE_NAME &>/dev/null; then
  aws iam create-role $AWS_OPTS \
    --role-name $ROLE_NAME \
    --assume-role-policy-document '{
      "Version": "2012-10-17",
      "Statement": [{
        "Effect": "Allow",
        "Principal": {"Service": "ec2.amazonaws.com"},
        "Action": "sts:AssumeRole"
      }]
    }' --query 'Role.Arn' --output text

  aws iam put-role-policy $AWS_OPTS \
    --role-name $ROLE_NAME \
    --policy-name inventrix-bedrock-access \
    --policy-document '{
      "Version": "2012-10-17",
      "Statement": [{
        "Effect": "Allow",
        "Action": ["bedrock:InvokeModel"],
        "Resource": "arn:aws:bedrock:*::foundation-model/amazon.nova-canvas-v1:0"
      }]
    }'
  echo "IAM role created: $ROLE_NAME"
else
  echo "Using existing IAM role: $ROLE_NAME"
fi

if ! aws iam get-instance-profile $AWS_OPTS --instance-profile-name $INSTANCE_PROFILE_NAME &>/dev/null; then
  aws iam create-instance-profile $AWS_OPTS --instance-profile-name $INSTANCE_PROFILE_NAME
  aws iam add-role-to-instance-profile $AWS_OPTS --instance-profile-name $INSTANCE_PROFILE_NAME --role-name $ROLE_NAME
  echo "Waiting for instance profile propagation..."
  sleep 10
else
  echo "Using existing instance profile: $INSTANCE_PROFILE_NAME"
fi

# Launch EC2 instance with IAM role attached
echo "Launching EC2 instance..."
INSTANCE_ID=$(aws ec2 run-instances $AWS_OPTS \
  --image-id $AMI_ID \
  --instance-type $INSTANCE_TYPE \
  --key-name $KEY_NAME \
  --security-group-ids $SG_ID \
  --iam-instance-profile Name=$INSTANCE_PROFILE_NAME \
  --user-data "$USER_DATA" \
  --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=$INSTANCE_NAME}]" \
  --query 'Instances[0].InstanceId' --output text)

echo "Instance ID: $INSTANCE_ID"
echo "Waiting for instance to be running..."
aws ec2 wait instance-running $AWS_OPTS --instance-ids $INSTANCE_ID

# Get public IP
PUBLIC_IP=$(aws ec2 describe-instances $AWS_OPTS --instance-ids $INSTANCE_ID --query 'Reservations[0].Instances[0].PublicIpAddress' --output text)
echo "Instance Public IP: $PUBLIC_IP"

echo "Waiting for instance initialization..."
echo "Checking if setup is complete..."
for i in {1..30}; do
  if ssh -i ${KEY_NAME}.pem -o StrictHostKeyChecking=no -o ConnectTimeout=10 ec2-user@$PUBLIC_IP "command -v pnpm >/dev/null 2>&1 && command -v pm2 >/dev/null 2>&1" 2>/dev/null; then
    echo "Instance ready!"
    break
  fi
  if [ $i -eq 30 ]; then
    echo "ERROR: Instance initialization timed out. Check user-data logs with:"
    echo "  ssh -i ${KEY_NAME}.pem ec2-user@$PUBLIC_IP 'sudo cat /var/log/cloud-init-output.log'"
    exit 1
  fi
  echo "Still initializing... ($i/30)"
  sleep 20
done

# Upload application code
echo "Uploading application code..."
cd "$(dirname "$0")"
tar czf /tmp/inventrix.tar.gz --exclude=node_modules --exclude=dist --exclude=.git --exclude=inventrix.db .
scp -i ${KEY_NAME}.pem -o StrictHostKeyChecking=no /tmp/inventrix.tar.gz ec2-user@$PUBLIC_IP:~/
rm /tmp/inventrix.tar.gz

# Deploy application
echo "Deploying application..."

# Prompt for JWT secret
read -sp "JWT_SECRET for production (min 32 chars): " JWT_SECRET_VALUE
echo ""
if [[ ${#JWT_SECRET_VALUE} -lt 32 ]]; then
  echo "ERROR: JWT_SECRET must be at least 32 characters."
  exit 1
fi

ssh -i ${KEY_NAME}.pem -o StrictHostKeyChecking=no ec2-user@$PUBLIC_IP << ENDSSH
cd ~
tar xzf inventrix.tar.gz
rm inventrix.tar.gz
pnpm install
pnpm build
cd packages/api
JWT_SECRET="$JWT_SECRET_VALUE" pm2 start dist/index.js --name inventrix-api --env production
pm2 save
pm2 startup | tail -1 | bash
ENDSSH

# Configure nginx with HTTPS
echo "Configuring nginx with HTTPS..."
ssh -i ${KEY_NAME}.pem ec2-user@$PUBLIC_IP << 'ENDSSH'
sudo mkdir -p /etc/nginx/conf.d /etc/nginx/ssl
sudo openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
  -keyout /etc/nginx/ssl/inventrix.key \
  -out /etc/nginx/ssl/inventrix.crt \
  -subj "/C=US/ST=State/L=City/O=Inventrix/CN=inventrix"
sudo tee /etc/nginx/conf.d/inventrix.conf > /dev/null <<'NGINX'
server {
    listen 80;
    server_name _;
    return 301 https://$host$request_uri;
}
server {
    listen 443 ssl;
    server_name _;

    ssl_certificate /etc/nginx/ssl/inventrix.crt;
    ssl_certificate_key /etc/nginx/ssl/inventrix.key;

    # TLS hardening
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers HIGH:!aNULL:!MD5:!RC4;
    ssl_prefer_server_ciphers on;
    ssl_session_cache shared:SSL:10m;
    ssl_session_timeout 10m;

    # Security headers
    add_header X-Content-Type-Options nosniff always;
    add_header X-Frame-Options DENY always;
    add_header X-XSS-Protection "1; mode=block" always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

    # Hide server version
    server_tokens off;

    location / {
        root /home/ec2-user/packages/frontend/dist;
        try_files $uri $uri/ /index.html;
    }
    location /api {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # Prevent direct access to Express from outside
        proxy_set_header Connection "";
    }
    location /health {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        access_log off;
    }
    location /images {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
    }
}
NGINX
sudo systemctl restart nginx
ENDSSH

echo ""
echo "=== Deployment Complete ==="
echo "Instance ID: $INSTANCE_ID"
echo "Public IP: $PUBLIC_IP"
echo "Application URL: https://$PUBLIC_IP (self-signed certificate — replace with ACM cert for production)"
echo "SSH Command: ssh -i ${KEY_NAME}.pem ec2-user@$PUBLIC_IP"
echo ""
echo "Note: Your browser will show a security warning due to the self-signed certificate."
echo "      For production, attach an ACM certificate via an Application Load Balancer."
echo ""
echo "IMPORTANT: Seed credentials were printed to the server console during first boot."
echo "           SSH in and check: pm2 logs inventrix-api --lines 20"
echo "           Both seed accounts require a password change on first login."
