import { Body, Controller, Get, HttpStatus, Inject, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import { NewProgram, Program, Programs as ProgramList } from '@wbssms/shared/attendance';
import { AllowInSection, CurrentAccess } from '../../platform/access.ts';
import { Refuses, Returns } from '../../platform/contract.ts';
import { Programs } from './programs.ts';

@ApiTags('Attendance')
@Controller('attendance/programs')
export class ProgramsController {
  constructor(@Inject(Programs) private readonly programs: Programs) {}

  /** Lists the Programs that the user manages or may run Sessions of. */
  @AllowInSection('programs.manage', 'sessions.run')
  @Get()
  @Returns(ProgramList)
  async list(@CurrentAccess() access: Access) {
    return { items: await this.programs.list(access, 'programs.manage', 'sessions.run') };
  }

  /** Creates a Program that is open, or for chosen Sections. */
  @AllowInSection('programs.manage')
  @Post()
  @Returns(Program, HttpStatus.CREATED)
  @Refuses(HttpStatus.BAD_REQUEST, 'A Section does not exist')
  @Refuses(HttpStatus.CONFLICT, 'Another Program has this name')
  create(
    @CurrentAccess() access: Access,
    @Body({ schema: NewProgram }) program: NewProgram,
  ): Promise<Program> {
    return this.programs.create(program, access);
  }
}
