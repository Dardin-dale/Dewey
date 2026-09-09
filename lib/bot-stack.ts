/**
 * AWS CDK stack for one bot (Dewey or Marian).
 *
 * The same construct deploys either bot; the profile decides the stack name
 * and whether AI credentials are allowed into the Lambda environment.
 */
import * as cdk from 'aws-cdk-lib';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as apigateway from 'aws-cdk-lib/aws-apigateway';
import { Construct } from 'constructs';
import * as path from 'path';
import { BotProfile, assertNoAiKeys } from '../src/bots';

export interface BotStackProps extends cdk.StackProps {
  profile: BotProfile;
}

export class BotStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: BotStackProps) {
    super(scope, id, props);
    const { profile } = props;

    // Refuse to synthesize an AI-free bot with AI keys in the environment.
    assertNoAiKeys(profile);

    const environment: Record<string, string> = {
      BOT: profile.id,
      DISCORD_BOT_PUBLIC_KEY: process.env.DISCORD_BOT_PUBLIC_KEY || '',
      DISCORD_BOT_SECRET_TOKEN: process.env.DISCORD_BOT_SECRET_TOKEN || '',
      GOOGLE_BOOKS_API_KEY: process.env.GOOGLE_BOOKS_API_KEY || '',
    };
    if (profile.ai) {
      environment.DEFAULT_LLM_PROVIDER = process.env.DEFAULT_LLM_PROVIDER || 'gemini';
      environment.GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
      environment.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || '';
    }

    const discordHandler = new nodejs.NodejsFunction(this, 'DiscordHandler', {
      runtime: lambda.Runtime.NODEJS_20_X,
      handler: 'handler',
      entry: path.join(__dirname, '../src/index.ts'),
      timeout: cdk.Duration.seconds(300),
      memorySize: 512,
      environment,
      bundling: {
        minify: true,
        sourceMap: true,
      },
    });

    // Allow the Lambda to invoke itself for async deferred processing.
    // Wildcard on the stack prefix avoids a circular dependency on its own ARN.
    discordHandler.addToRolePolicy(
      new cdk.aws_iam.PolicyStatement({
        actions: ['lambda:InvokeFunction'],
        resources: [`arn:aws:lambda:${this.region}:${this.account}:function:${id}-*`],
      })
    );

    const api = new apigateway.RestApi(this, `${profile.name}Api`, {
      restApiName: `${profile.name} Discord Bot API`,
      description: `API for ${profile.name} Discord bot interactions`,
      deployOptions: { stageName: 'prod' },
    });

    api.root.addResource('interactions').addMethod(
      'POST',
      new apigateway.LambdaIntegration(discordHandler, {
        requestTemplates: { 'application/json': '{ "statusCode": "200" }' },
      })
    );

    new cdk.CfnOutput(this, 'ApiEndpoint', {
      value: api.url,
      description: 'API Gateway endpoint URL',
      exportName: `${id}ApiEndpoint`,
    });

    new cdk.CfnOutput(this, 'DiscordInteractionsUrl', {
      value: `${api.url}interactions`,
      description: 'Discord Interactions Endpoint URL',
      exportName: `${id}DiscordInteractionsUrl`,
    });
  }
}
