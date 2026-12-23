import { Module } from '@nestjs/common';
import { WiapyConnectionService } from './wiapy-connection.service';
import { WiapySalesService } from './wiapy-sales.service';
import { WiapySubscriptionsService } from './wiapy-subscriptions.service';
import { WiapyController } from './wiapy.controller';

/** Wiapy pelo MCP: conexão OAuth por painel, vendas e assinaturas lidas na hora. */
@Module({
  controllers: [WiapyController],
  providers: [WiapyConnectionService, WiapySalesService, WiapySubscriptionsService],
  exports: [WiapySalesService, WiapySubscriptionsService],
})
export class WiapyModule {}
