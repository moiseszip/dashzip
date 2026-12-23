import { Module } from '@nestjs/common';
import { CampaignsModule } from '../campaigns/campaigns.module';
import { FinanceModule } from '../finance/finance.module';
import { PreferencesService } from './preferences.service';
import { OverviewEmojiController, PreferencesController, SummaryController } from './summary.controller';
import { SummaryService } from './summary.service';
import { WebhookSubscriptionsService } from './webhook-subscriptions.service';
import { WiapyModule } from '../wiapy/wiapy.module';

import { WorkspacesModule } from '../workspaces/workspaces.module';

@Module({
  imports: [FinanceModule, CampaignsModule, WiapyModule, WorkspacesModule],
  controllers: [SummaryController, PreferencesController, OverviewEmojiController],
  providers: [SummaryService, PreferencesService, WebhookSubscriptionsService],
})
export class SummaryModule {}
