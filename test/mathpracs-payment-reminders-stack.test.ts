import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { MathPracsPaymentRemindersStack } from '../lib/mathpracs-payment-reminders-stack';

const app = new cdk.App({ context: { 'aws:cdk:bundling-stacks': [] } });
const stack = new MathPracsPaymentRemindersStack(app, 'MathPracsPaymentRemindersStack', { env: { account: '655383751455', region: 'us-east-1' } });
const template = Template.fromStack(stack);

test('has one alarm per payment Lambda, for any failure it reports', () => {
  const lambdaNames = ['mathpracs-student-payment-reminder', 'mathpracs-tutor-payment-reminder', 'mathpracs-business-payment-reminder', 'mathpracs-muaz-only-adjustment'];

  template.resourceCountIs('AWS::CloudWatch::Alarm', lambdaNames.length);
  for (const lambdaName of lambdaNames) {
    template.hasResourceProperties('AWS::Lambda::Function', { FunctionName: lambdaName });
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: lambdaName,
      Namespace: 'MathPracs/PaymentReminders',
      MetricName: 'Failures',
      Dimensions: [{ Name: 'FunctionName', Value: lambdaName }],
      Threshold: 1,
      AlarmActions: [{ Ref: Match.stringLikeRegexp('^PaymentRemindersAlarmTopic') }],
    });
  }
});
