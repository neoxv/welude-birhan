import { Module } from '@nestjs/common';
import { History } from './history.ts';
import { ListsController } from './lists.controller.ts';
import { Lists } from './lists.ts';
import { MemberNumbering } from './member-numbering.ts';
import { OrganizationController } from './organization.controller.ts';
import { Organization } from './organization.ts';
import { SectionsController } from './sections.controller.ts';
import { Sections } from './sections.ts';
import { SettingsController } from './settings.controller.ts';
import { Thresholds } from './thresholds.ts';

@Module({
  controllers: [SectionsController, ListsController, OrganizationController, SettingsController],
  providers: [Sections, Lists, Organization, Thresholds, MemberNumbering, History],
  exports: [Sections, Lists, Thresholds, MemberNumbering],
})
export class SettingsModule {}
