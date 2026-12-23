import { Body, Controller, Get, Inject, Patch, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  SettingHistory,
  SettingHistoryQuery,
  Thresholds as ThresholdValues,
  ThresholdsChange,
} from '@wbssms/shared/settings';
import { Allow } from '../../platform/access.ts';
import { Returns } from '../../platform/contract.ts';
import { History } from './history.ts';
import { Thresholds } from './thresholds.ts';

@ApiTags('Settings')
@Controller('settings')
export class SettingsController {
  constructor(
    @Inject(Thresholds) private readonly thresholds: Thresholds,
    @Inject(History) private readonly history: History,
  ) {}

  /** Shows the numbers behind the rules. */
  @Allow('settings.manage')
  @Get('thresholds')
  @Returns(ThresholdValues)
  showThresholds() {
    return this.thresholds.current();
  }

  /** Changes some of the numbers behind the rules, from now on. */
  @Allow('settings.manage')
  @Patch('thresholds')
  @Returns(ThresholdValues)
  changeThresholds(@Body({ schema: ThresholdsChange }) changes: ThresholdsChange) {
    return this.thresholds.change(changes);
  }

  /** Lists who changed which setting and when, the latest first. */
  @Allow('settings.view_history')
  @Get('history')
  @Returns(SettingHistory)
  showHistory(@Query({ schema: SettingHistoryQuery }) { before }: SettingHistoryQuery) {
    return this.history.page(before);
  }
}
