import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Access, Permission } from '@wbssms/shared/access';
import type { NewProgram, Program } from '@wbssms/shared/attendance';
import { eq, inArray, sql } from 'drizzle-orm';
import { NoAccess } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { violates } from '../../platform/database/violation.ts';
import { AuditTrail, changesBetween, RecordNames } from '../audit/index.ts';
import { Sections } from '../settings/index.ts';
import { program } from './tables.ts';

/**
 * Whether the user has the permission for the whole Program: someone who has it only in some
 * Sections needs it in every Section of the Program, and never has it for an open one.
 */
export function coversProgram(
  access: Access,
  permission: Permission,
  { sectionIds }: Pick<Program, 'sectionIds'>,
): boolean {
  if (access.may(permission)) return true;
  return sectionIds?.every((sectionId) => access.may(permission, { sectionId })) ?? false;
}

/**
 * Refuses a request about a Program that the user does not have the permission for. Someone limited
 * to some Sections is refused alike if there is no such Program, so as not to tell what exists.
 */
export function requireProgram(
  access: Access,
  permission: Permission,
  found: Pick<Program, 'sectionIds'> | undefined,
): void {
  if (!coversProgram(access, permission, found ?? { sectionIds: null })) {
    throw new NoAccess([permission]);
  }
}

/** The recurring gatherings that attendance is taken at. */
@Injectable()
export class Programs {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(Sections) private readonly sections: Sections,
    @Inject(RecordNames) names: RecordNames,
  ) {
    names.register('attendance.program', { namesOf: (ids) => this.#namesOf(ids) });
  }

  /** Every Program for which the user has one of these permissions, ordered by name. */
  async list(access: Access, ...anyOf: Permission[]): Promise<Program[]> {
    const programs = await this.database.connection
      .select(columns)
      .from(program)
      .orderBy(sql`lower(${program.name})`);
    return programs.filter((one) =>
      anyOf.some((permission) => coversProgram(access, permission, one)),
    );
  }

  /** The Program with this id, if the user has the permission for the whole of it. */
  async requireFor(access: Access, permission: Permission, id: string): Promise<Program> {
    const [found] = await this.database.connection
      .select(columns)
      .from(program)
      .where(eq(program.id, id));
    requireProgram(access, permission, found);
    if (!found) {
      throw new ApiError(
        HttpStatus.NOT_FOUND,
        'attendance.program_not_found',
        'There is no such Program',
      );
    }
    return found;
  }

  async create({ name, sectionIds: chosen }: NewProgram, access: Access): Promise<Program> {
    const sectionIds = chosen && [...new Set(chosen)];
    for (const id of sectionIds ?? []) await this.sections.require(id);
    requireProgram(access, 'programs.manage', { sectionIds });
    const created: Program = { id: randomUUID(), name, sectionIds };
    return this.database.transaction(async () => {
      await this.#insert(created);
      await this.audit.recordChange({
        action: 'attendance.program_created',
        recordType: 'attendance.program',
        recordId: created.id,
        changes: changesBetween(null, { name, sectionIds }, { sensitive: [] }),
      });
      return created;
    });
  }

  async #insert(created: Program): Promise<void> {
    try {
      await this.database.connection
        .insert(program)
        .values({ ...created, createdAt: this.clock.now() });
    } catch (error) {
      if (!violates(error, 'program_name_unique')) throw error;
      throw new ApiError(
        HttpStatus.CONFLICT,
        'attendance.program_name_taken',
        'Another Program has this name',
      );
    }
  }

  async #namesOf(ids: string[]): Promise<Map<string, string>> {
    const found = await this.database.connection
      .select({ id: program.id, name: program.name })
      .from(program)
      .where(inArray(program.id, ids));
    return new Map(found.map(({ id, name }) => [id, name]));
  }
}

const columns = { id: program.id, name: program.name, sectionIds: program.sectionIds };
