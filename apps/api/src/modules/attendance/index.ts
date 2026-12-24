/** The public interface of the attendance module: everything other modules may use. */
export { AttendanceModule as default } from './attendance.module.ts';
export { AttendanceMerge } from './merge.ts';
export {
  type AttendanceAsked,
  AttendanceFigures,
  type PersonFigures,
  type SessionFigures,
} from './attendance-figures.ts';
export { SchoolMonths } from './school-months.ts';
export { personIds } from './person-ids.ts';
