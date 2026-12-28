import { crmSettingsAction } from '@/server/domains/crm/actions';
import { leadSettingsAction } from '@/server/domains/crm/lead-actions';
import { pipelineSettingsAction } from '@/server/domains/crm/opportunity-actions';
import { caseSetupAction } from '@/server/domains/crm/case-actions';
import { slaSetupAction } from '@/server/domains/crm/sla-actions';
import { inboundAddressesAction } from '@/server/domains/crm/inbox-actions';
import { whatsappSetupAction } from '@/server/domains/crm/whatsapp-actions';
import { socialSetupAction } from '@/server/domains/crm/social-actions';
import { activityRulesAction } from '@/server/domains/crm/activity-actions';
import { surveyTemplatesAction } from '@/server/domains/crm/survey-actions';
import { categoriesAction } from '@/server/domains/crm/knowledge-actions';
import { CrmSettingsClient } from '@/components/admin/crm/CrmSettingsClient';
import { SettingsFrame } from '@/components/admin/settings/frame';

export default function Page() {
  return (
    <SettingsFrame label="the CRM settings">
      <CrmSettingsClient firstPromise={crmSettingsAction()} leadsPromise={leadSettingsAction()} pipelinesPromise={pipelineSettingsAction()} casesPromise={caseSetupAction()} slaPromise={slaSetupAction()} inboundPromise={inboundAddressesAction()} whatsappPromise={whatsappSetupAction()} socialPromise={socialSetupAction()} rulesPromise={activityRulesAction()} surveysPromise={surveyTemplatesAction()} categoriesPromise={categoriesAction()} />
    </SettingsFrame>
  );
}
