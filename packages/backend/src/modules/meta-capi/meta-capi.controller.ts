import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import { timingSafeEqual } from 'crypto';
import { AuthGuard } from '../../common/guards/auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SupabaseService } from '../../shared/services/supabase.service';
import { EncryptionService } from '../../shared/services/encryption.service';
import { MetaCapiService } from './meta-capi.service';
import { CapiWorkspaceQueryDto, UpdateCapiSettingsDto } from './dto/capi-settings.dto';
import { normalizePlatforms, PLATFORM_PARAM } from '../tracking/checkout-routing';

const SETTINGS_COLUMNS =
  'tracking_platform, tracking_param, tracking_domain, meta_pixel_id, meta_capi_token, meta_test_event_code, meta_mirror_browser';
const MISSING_COLUMN = '42703';

const emptyToNull = (v: string | undefined) => (v === undefined ? undefined : v.trim() || null);

/** Configuração da CAPI e do snippet, e o registro dos envios. */
@Controller('capi')
@UseGuards(AuthGuard)
export class MetaCapiController {
  constructor(
    private readonly capi: MetaCapiService,
    private readonly supabase: SupabaseService,
    private readonly encryption: EncryptionService,
  ) {}

  @Get('settings')
  async getSettings(@CurrentUser('id') userId: string, @Query() query: CapiWorkspaceQueryDto) {
    await this.capi.assertOwner(userId, query.workspace_id);
    const read = (select: string) =>
      this.supabase.getClient().from('workspaces').select(select).eq('id', query.workspace_id).single();
    let { data, error } = (await read(`${SETTINGS_COLUMNS}, tracking_platforms`)) as { data: any; error: any };
    // Sem a migration 20261216120000: a lista vem do checkout único.
    if (error?.code === MISSING_COLUMN) ({ data, error } = (await read(SETTINGS_COLUMNS)) as { data: any; error: any });
    if (error) throw new Error(error.message);

    const { meta_capi_token, tracking_platforms, ...rest } = data;
    const platforms = normalizePlatforms(tracking_platforms);
    return {
      ...rest,
      tracking_platforms: platforms.length ? platforms : normalizePlatforms([rest.tracking_platform]),
      has_capi_token: !!meta_capi_token,
    };
  }

  @Patch('settings')
  async updateSettings(@CurrentUser('id') userId: string, @Body() body: UpdateCapiSettingsDto) {
    await this.capi.assertOwner(userId, body.workspace_id);

    const update: Record<string, unknown> = {};
    const platform = emptyToNull(body.tracking_platform);
    if (platform !== undefined) {
      update.tracking_platform = platform;
      // Cliente antigo (app instalado com o bundle anterior) manda só o
      // checkout único: a lista acompanha, senão o tracker.js seguiria nela.
      if (body.tracking_platforms === undefined) update.tracking_platforms = normalizePlatforms([platform]);
    }
    if (body.tracking_param !== undefined) update.tracking_param = body.tracking_param;
    // A lista manda: o primeiro vira o checkout principal, que é o que as
    // versões anteriores e o parâmetro único ainda leem.
    if (body.tracking_platforms !== undefined) {
      const platforms = normalizePlatforms(body.tracking_platforms);
      update.tracking_platforms = platforms;
      update.tracking_platform = platforms[0] ?? null;
      update.tracking_param = platforms[0] ? PLATFORM_PARAM[platforms[0]] : 'sck';
    }
    const domain = emptyToNull(body.tracking_domain);
    if (domain !== undefined) update.tracking_domain = domain?.toLowerCase() ?? null;
    const pixel = emptyToNull(body.meta_pixel_id);
    if (pixel !== undefined) update.meta_pixel_id = pixel;
    const token = emptyToNull(body.meta_capi_token);
    if (token !== undefined) update.meta_capi_token = token ? this.encryption.encrypt(token) : null;
    const testCode = emptyToNull(body.meta_test_event_code);
    if (testCode !== undefined) update.meta_test_event_code = testCode;
    if (body.meta_mirror_browser !== undefined) update.meta_mirror_browser = body.meta_mirror_browser;

    if (Object.keys(update).length > 0) {
      const write = (fields: Record<string, unknown>) =>
        this.supabase.getClient().from('workspaces').update(fields).eq('id', body.workspace_id);
      let { error } = await write(update);
      // Banco sem a migration 20261216120000: um checkout só ainda cabe nas
      // colunas antigas; a lista com vários precisa dela.
      if (error?.code === MISSING_COLUMN && 'tracking_platforms' in update) {
        const { tracking_platforms: list, ...legacy } = update;
        if ((list as string[]).length > 1) {
          throw new BadRequestException(
            'O banco ainda não aceita vários checkouts por painel. Aplique a migration 20261216120000_tracking_platforms.sql.',
          );
        }
        ({ error } = await write(legacy));
      }
      if (error) throw new Error(error.message);
      this.capi.invalidateConfig(body.workspace_id);
    }
    return this.getSettings(userId, { workspace_id: body.workspace_id });
  }

  @Get('events')
  listEvents(@CurrentUser('id') userId: string, @Query() query: CapiWorkspaceQueryDto) {
    return this.capi.listEvents(userId, query.workspace_id);
  }

  @Get('events/:id')
  getEvent(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: CapiWorkspaceQueryDto,
  ) {
    return this.capi.getEvent(userId, query.workspace_id, id);
  }

  @Post('retry')
  async retry(@CurrentUser('id') userId: string, @Body() body: CapiWorkspaceQueryDto) {
    await this.capi.assertOwner(userId, body.workspace_id);
    return this.capi.retryFailed(body.workspace_id);
  }
}

/**
 * Reenvio agendado pela Vercel Cron (vercel.json). A Vercel chama com
 * GET e `Authorization: Bearer $CRON_SECRET`. Sem a variável, a rota fica
 * fechada.
 */
@SkipThrottle()
@Controller('capi')
export class MetaCapiCronController {
  constructor(
    private readonly capi: MetaCapiService,
    private readonly config: ConfigService,
  ) {}

  @Get('retry-cron')
  async retryCron(@Headers('authorization') authorization: string | undefined) {
    const secret = this.config.get<string>('CRON_SECRET');
    const expected = Buffer.from(`Bearer ${secret ?? ''}`);
    const got = Buffer.from(authorization ?? '');
    if (!secret || got.length !== expected.length || !timingSafeEqual(got, expected)) {
      throw new UnauthorizedException();
    }
    return this.capi.retryFailed();
  }
}
