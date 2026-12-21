import * as cdk from 'aws-cdk-lib';
import * as codebuild from 'aws-cdk-lib/aws-codebuild';
import * as codepipeline from 'aws-cdk-lib/aws-codepipeline';
import * as codepipeline_actions from 'aws-cdk-lib/aws-codepipeline-actions';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';
import { CodePipeline, CodePipelineSource, ShellStep } from 'aws-cdk-lib/pipelines';
import { MathPracsPaymentRemindersStage } from './mathpracs-payment-reminders-stage';

const CDK_REPO = 'ahsanjkhan/MathPracsPaymentRemindersCDK';
const LAMBDA_REPO = 'ahsanjkhan/MathPracsPaymentRemindersLambda';
const MAIN_BRANCH = 'main';
const SYNTH_ACTION_NAME = 'Synth';
const ASSETS_STAGE_NAME = 'Assets';
const STRIP_ASSETS_ACTION_NAME = 'StripAssets';
const TEMPLATES_ARTIFACT_NAME = 'Templates';
const CLOUDFORMATION_PROVIDER = 'CloudFormation';

export class MathPracsPaymentRemindersPipelineStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const connectionArn = ssm.StringParameter.valueForStringParameter(this, '/mathpracs/github-connection-arn');

    const cdkSource = CodePipelineSource.connection(CDK_REPO, MAIN_BRANCH, {
      connectionArn,
      triggerOnPush: true,
    });

    const lambdaSource = CodePipelineSource.connection(LAMBDA_REPO, MAIN_BRANCH, {
      connectionArn,
      triggerOnPush: true,
    });

    const pipeline = new CodePipeline(this, 'Pipeline', {
      pipelineName: 'MathPracsPaymentRemindersPipeline',
      pipelineType: codepipeline.PipelineType.V2,
      crossAccountKeys: true,
      synth: new ShellStep('Synth', {
        input: cdkSource,
        additionalInputs: {
          '../MathPracsPaymentRemindersLambda': lambdaSource,
        },
        commands: [
          'npm ci',
          'npm test',
          'npx cdk synth',
        ],
      }),
    });

    pipeline.addStage(new MathPracsPaymentRemindersStage(this, 'Beta', {
      env: { account: '655383751455', region: 'us-east-1' },
    }));

    pipeline.addStage(new MathPracsPaymentRemindersStage(this, 'Prod', {
      env: { account: '786802935034', region: 'us-east-1' },
    }));

    pipeline.buildPipeline();
    this.deployFromTemplatesOnly(pipeline.pipeline);
  }

  private deployFromTemplatesOnly(codePipeline: codepipeline.Pipeline): void {
    const synthAction = codePipeline.stages.flatMap((stage) => stage.actions).find((action) => action.actionProperties.actionName === SYNTH_ACTION_NAME);
    const synthOutput = synthAction!.actionProperties.outputs![0];
    const templates = new codepipeline.Artifact(TEMPLATES_ARTIFACT_NAME);

    const stripAssetsProject = new codebuild.PipelineProject(this, STRIP_ASSETS_ACTION_NAME, {
      buildSpec: codebuild.BuildSpec.fromObject({
        version: '0.2',
        phases: {
          build: {
            commands: ['find . -maxdepth 1 -name "asset.*" -exec rm -rf {} +'],
          },
        },
        artifacts: {
          files: ['**/*'],
        },
      }),
    });

    codePipeline.stages.find((stage) => stage.stageName === ASSETS_STAGE_NAME)!.addAction(new codepipeline_actions.CodeBuildAction({
      actionName: STRIP_ASSETS_ACTION_NAME,
      project: stripAssetsProject,
      input: synthOutput,
      outputs: [templates],
    }));

    const cfnPipeline = codePipeline.node.defaultChild as codepipeline.CfnPipeline;
    const synthArtifactName = synthOutput.artifactName!;
    const synthArtifactPrefix = `${synthArtifactName}::`;
    const renderedStages = cfnPipeline.stages;
    const deployStagesFromTemplates: cdk.IResolvable = {
      creationStack: [],
      toString: () => TEMPLATES_ARTIFACT_NAME,
      resolve: (context: cdk.IResolveContext) => (context.resolve(renderedStages) as codepipeline.CfnPipeline.StageDeclarationProperty[]).map((stage) => ({
        ...stage,
        actions: (stage.actions as codepipeline.CfnPipeline.ActionDeclarationProperty[]).map((action) => {
          const actionTypeId = action.actionTypeId as codepipeline.CfnPipeline.ActionTypeIdProperty;
          const inputArtifacts = (action.inputArtifacts ?? []) as codepipeline.CfnPipeline.InputArtifactProperty[];
          if (actionTypeId.provider !== CLOUDFORMATION_PROVIDER || !inputArtifacts.some((input) => input.name === synthArtifactName)) {
            return action;
          }
          const configuration = Object.fromEntries(Object.entries(action.configuration as Record<string, unknown>).map(([key, value]) => [
            key,
            typeof value === 'string' && value.startsWith(synthArtifactPrefix) ? `${TEMPLATES_ARTIFACT_NAME}::${value.slice(synthArtifactPrefix.length)}` : value,
          ]));
          return { ...action, inputArtifacts: [{ name: TEMPLATES_ARTIFACT_NAME }], configuration };
        }),
      })),
    };
    cfnPipeline.stages = deployStagesFromTemplates;
  }
}
