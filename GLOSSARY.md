# Welude Birhan Sunday School

The language of the Welude Birhan (ውሉደ ብርሃን) Sunday School Management System, WBSSMS: who belongs to the school, in what standing, and which programs they attend.

## Language

### People

**Person**:
A human the school holds identity data about, whether or not they belong to the school. A guardian may be only a Person.
_Avoid_: Contact, user

**Learner**:
A Person registered to study or attend who does not yet hold a Membership.
_Avoid_: Student, visitor, unregistered member

**Former Learner**:
A Learner of whom it is on record that they left the school or died. A Member who leaves is Terminated instead.
_Avoid_: Terminated Learner, inactive, dropout

**Member**:
A Person who holds a Membership.
_Avoid_: User, student

**Membership**:
A Person's formal belonging to the school, which begins when a registration form is accepted.
_Avoid_: Account, registration

**Member Number**:
The permanent identifier issued with a Membership, such as C190001: a Section letter, the Ethiopian year the person joined, and a sequence. It never changes and is never reused, so its letter can differ from the person's current Section.
_Avoid_: ID, UBB number

### Standing

**Category**:
What kind of Member someone is: Child, Candidate, Regular, Special Regular or Honorary.
_Avoid_: Type, status

**Status**:
What state a Membership is in: Probation, Active, On Leave, Suspended or Terminated.
_Avoid_: Category, state

**Form**:
The registration instrument that starts or changes a Membership: Child, Temporary, Permanent or Honorary.
_Avoid_: Application, sheet

**Recorded Decision**:
An outcome the school decided on paper, such as a suspension, entered with its reason, date and Council minute number.
_Avoid_: Approval, request

### Groupings

The Amharic word ክፍል can mean any of the first three terms below; always use the specific term.

**Section**:
An age-based division of the school: Children (ሕጻናት), Juniors (ታዳጊዎች), Intermediates (ማዕከላውያን), Youth (ወጣቶች) or Adults (ጎልማሶች). Both Learners and Members belong to one.
_Avoid_: Department, class, age group

**Department**:
A service body under the Executive Board, such as Song & Fine Arts (አገልግሎት ክፍል).
_Avoid_: Section, unit

**Class Group**:
A teaching group within one academic year, such as Grade 5 A (የትምህርት ክፍል).
_Avoid_: Section, class

### Attendance

**Program**:
A recurring gathering the school takes attendance at, such as the Sunday liturgy.
_Avoid_: Activity, event

**Session**:
One dated occurrence of a Program at which attendance is taken.
_Avoid_: Event, meeting

**Closed Session**:
A Session whose attendance is complete: whoever was on its Roster and did not come is Absent, or Excused if they were On Leave that day. It can be corrected for some days after the day of the Session, a number that is fixed when it closes, and is then **Locked**, which means that nothing about it changes any more.
_Avoid_: Finished, archived

**Correction**:
A change to something that was recorded wrongly, with its reason: about one person at a Closed Session, or about a Membership that was copied from the papers. The old value stays on record.
_Avoid_: Edit, override

**Roster**:
The people expected at a Session. An open Program has none, so nobody can be absent from it.
_Avoid_: List, class list

**Member Card**:
The printed card carrying a person's QR code. Learners hold one too, marked "Learner" and without a Member Number.
_Avoid_: ID card, badge

### Roles

**System Administrator**:
The person the school trusts to manage accounts, roles and settings inside the system. Not the team that builds or hosts it.
_Avoid_: IT team, developer, superuser
