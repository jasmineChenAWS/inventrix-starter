#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { NetworkStack } from './stacks/network-stack.js';
import { ComputeStack } from './stacks/compute-stack.js';
import { FrontendStack } from './stacks/frontend-stack.js';

const app = new cdk.App();

const env = {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region: process.env.CDK_DEFAULT_REGION || 'ap-southeast-2',
};

const network = new NetworkStack(app, 'InventrixNetwork', { env });

const compute = new ComputeStack(app, 'InventrixCompute', {
  env,
  vpc: network.vpc,
  albSecurityGroup: network.albSecurityGroup,
  ec2SecurityGroup: network.ec2SecurityGroup,
});

new FrontendStack(app, 'InventrixFrontend', {
  env,
  apiUrl: compute.albDnsName,
});

app.synth();
