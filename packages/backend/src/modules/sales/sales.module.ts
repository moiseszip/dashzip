import { Module } from '@nestjs/common';
import { SalesService } from './sales.service';
import { JourneyService } from './journey.service';
import { SalesController } from './sales.controller';
import { TrackingModule } from '../tracking/tracking.module';
import { DebugModule } from '../debug/debug.module';
import { FinanceModule } from '../finance/finance.module';
import { WiapyModule } from '../wiapy/wiapy.module';

import { WorkspacesModule } from '../workspaces/workspaces.module';

@Module({
  imports: [TrackingModule, DebugModule, FinanceModule, WiapyModule, WorkspacesModule],
  controllers: [SalesController],
  providers: [SalesService, JourneyService],
  exports: [SalesService],
})
export class SalesModule {}
