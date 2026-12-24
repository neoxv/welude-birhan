# Running the system

This guide is for whoever looks after the system at the school. You do not have to be a programmer.

Read "Before real data is entered" at the end first. Until everything on that list is done, use the system with made-up people only.

## What you need

- The computer on which the system runs. It stays on whenever the school uses the system.
- The program Docker Desktop on it (on a Linux server: Docker Engine with Compose), installed and running.
- The folder of the project on that computer.
- An authenticator app on your phone, such as Google Authenticator.
- A safe place away from this computer for backups, such as an encrypted USB disk that is kept elsewhere.
- A second safe place for one small file with passwords, such as a password manager.

Some steps are commands. Open the program Terminal and go to the folder of the project: type `cd` and a space, drag the folder into the window, and press Enter. Then copy a command from a grey box, press Enter, and wait until it has finished. If a command does not say what this guide says it should, stop and ask a developer. Do not try other commands.

## Try it with made-up people

This fills an empty system with a made-up school: 5,000 people, 12 weeks of attendance and 20 members of staff. Everyone in it has the grandfather's name "Example". It is for learning and for showing.

1. Start the system. The first time takes several minutes.

   ```
   docker compose up --detach --wait
   ```

2. Fill it. Choose a name for yourself instead of `almaz`, and a password of at least 12 characters. Nothing appears while you type the password. It takes some minutes, and at the end it shows the names with which you can sign in. All of them have the password that you typed.

   ```
   docker compose run --rm fill almaz
   ```

3. Open `https://localhost` in Chrome, Edge or Firefox on the same computer. The browser warns, because this computer vouches for itself. For a trial, choose "Advanced" and go on.

The command refuses if the system is in use already. Never enter a real person into a system that was filled like this.

When you are done, delete it. **This deletes everything in the system for good. Never do it on a system with real people.**

```
docker compose down --volumes
```

## Start the real system

Do this once, on a system that has never been started or that you have just deleted as above.

1. Make the file with the settings, and open it. It is called `.env`.

   ```
   cp -n .env.example .env
   chmod 600 .env
   open -e .env
   ```

   On Linux, open it with `nano .env` instead of the last line.

2. Fill in these lines, right behind the `=` and without spaces:
   - `SITE_ADDRESS`: the name that people type to open the system, such as `members.example.org`. With a name on the internet that leads to this computer, browsers open it without a warning. With only an address in the network of the school, each computer and phone must first be told to trust it; ask a developer. For a name on the internet, the system tells browsers to use only HTTPS with that name for the next year (`Strict-Transport-Security`), so do not use the same name for anything without HTTPS; it does not say this for `localhost` or an address made of numbers. With every page it also tells the browser to load scripts, styles and pictures only from the system itself (`Content-Security-Policy`).
   - `DATABASE_OWNER_PASSWORD` and `DATABASE_APP_PASSWORD`: two different long passwords, of letters and digits only. Nobody has to type them again. The first one cannot be changed here later.
   - `ENCRYPTION_KEY`: this command makes one. Copy all of its answer, also the `=` at the end.

     ```
     openssl rand -base64 32
     ```

3. Save the file and close it. **Now put a copy of it in the second safe place, apart from the backups.** Whoever has both a backup and this file can read everything. Whoever loses this file loses what is written under [If the key is lost](#if-the-key-is-lost).

4. Start the system.

   ```
   docker compose up --detach --wait
   ```

5. Check that the passwords and the key are your own. This command must show **nothing**:

   ```
   docker compose logs api | grep WARNING
   ```

6. Create the first System Administrator, here `almaz`.

   ```
   docker compose run --rm setup almaz
   ```

7. Open the system in a browser and sign in. It asks you to set up two-step sign-in with your phone, and then shows recovery codes. Print them and lock them away: they let you in if the phone is lost.

8. In the menu, open "Users" and add a **second System Administrator**, a person you trust. Someone who types a wrong password five times is locked out until another System Administrator unlocks them.

9. Add the other users and give each a role.

10. Say who the **HR Heads, Records Officers and HR Officers** are. The register is still empty, so a Records Officer first registers them under "Register a person", as Learners without a Form. Their Membership comes later with the import, or another officer files their Form. Then open the page of each user and choose which person of the register they are. Do this before the first import.

    An HR Head cannot record decisions without it. For the others, the system cannot tell which record is their own: it then does not stop them from filing their own Form, correcting their own attendance, or importing a row about themselves.

11. Make a first backup, and try to restore it, as described below.

After a power cut or a restart of the computer the system starts by itself, once Docker runs. Set Docker Desktop to start when you sign in to the computer.

To stop the system and to start it again, without losing anything:

```
docker compose stop
docker compose up --detach --wait
```

## Every day and every month

- **Close every Session** on the day itself. It can be corrected for 7 days after the day of the Session, however late it is closed, so one that is closed later than that cannot be corrected at all. One that is still open 30 days after the end of its month is left out of the figures of the school for good. The page "Sessions" lists those that were left open.
- **The number of days until a Session locks** is one of the "Settings". A new number applies only to Sessions that are closed after the change. It never opens a Session that is locked.
- **After a power cut**, write down on paper who came. An HR Officer opens the Session on the page "Sessions", where it says "Not opened", chooses "Enter the attendance later", says why, enters everyone on the list and closes the Session. That is possible until the day on which it would lock, so 7 days after the Session if nobody changed the setting.
- **When a Learner leaves or dies**, an HR Officer records it on the tab "Membership" of the person, under "Record that this Learner leaves or comes back". Otherwise they stay on the Roster and are Absent at every Session. The same form says that they are back, or that it was a mistake. For a Member, the HR Head records a Termination.
- **Look at "Follow-up lists"** each week: Records Officers for people who turned 18 and birth dates to review, HR Officers for Probations that end, both for children whose guardian has died, HR Heads for people whose Section does not fit and for old dates to compare with the papers.
- **Leave the system on over midnight.** It then does what is due on the new day, such as making a Child who turned 18 a Candidate. If it was off, it catches up when it starts.
- **Look once a week** that there is a new backup, and that there is still room on the disk.

Some things cannot be taken back. Tell the officers who do them:

- **A decision** of the HR Head cannot be deleted. If it was wrong, record another one that puts it right. If Special Regular was recorded by mistake, the HR Head takes it back under "Correct the Membership".
- **A Member Number** never changes, even if the year of joining was wrong and is corrected.
- **An old paper Form** is filed with the date on the paper, not with today's date. The Member Number gets the year of that date and keeps it. If the date is of an earlier year, it appears on the list "Old dates to check" of the HR Head, who compares it with the paper. Nothing waits for that.
- **What was copied wrongly from the papers of a Membership** can be corrected by an HR Head, with a reason, on the tab "Membership" of the profile: the old paper ID, the day of joining, since when somebody is Regular, what a Form says ("not verified" too), and a wrong Category. If the completed years as a Regular Member change with it, the page says so before it saves. Nobody corrects their own. If something was recorded for a later day that would then not have been possible, such as a leave, the system says so and changes nothing.
- **Two records that were joined** stay joined. The system asks before.
- **An import** cannot be undone. See [Import people from Excel](#import-people-from-excel).
- **A paper ID** from the old system is checked during an import. When you register someone by hand, search for the paper ID first, because the form does not notice that it is in use.

## Import people from Excel

A Records Officer does this. Tell them, before the first real file:

- Each Records Officer's account is linked to their person in the register, as in step 10 above. The page "Import people" reminds those whose account is not.
- Read the checked file well before "Enter into the register", because it cannot be undone.
- **Choose all rows of the same person together.** Only then are the guardian and the consent taken over from the later rows.
- If the connection fails, press the button again. Nobody is added twice.
- While a large file goes in, for some seconds nobody else can register people.
- Put the rows with errors into a new Excel file of their own, correct them there, and upload it. The good rows need not wait.
- "Same person" adds nobody, and what is on record stays. Someone known only as a guardian gets the missing details, and a Learner may become a Member.
- Children in the file who are 18 already become Candidates within a day. If only the year of birth is known, they appear on the follow-up list of birth dates.

The rows that fit go into the register. A row that no longer fits **comes back** with the reason beside it:

| Why it comes back                                                     | What to do                                                                                                           |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| The row is about yourself                                             | Another Records Officer enters it                                                                                    |
| Two rows of the same person contradict each other                     | Leave out the row that is wrong, and save the other one again                                                        |
| The guardian has died                                                 | Somebody who has died cannot be the primary guardian. Name another one                                               |
| The person is a Learner on record, and the row needs the HR Head      | See below                                                                                                          |

For a Learner whose row needs the HR Head:

1. Leave the row out.
2. File the Form by hand in the profile, under "Membership", with the **date on the paper**. If they joined with one Form and became Regular with a later one, file both, the earlier one first. If the proof of a completion is missing, a Form of an earlier year can say so and is marked as not verified. A Form of this year needs the proof first.
3. Then the HR Head records the Status or Category in the profile.

A row that is in the register can also say what it did **not** take over. Read these after each import:

| What the row says                             | What to do                                                                                                        |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| The Membership was not taken over             | Compare the row with the profile. If the row is right, the HR Head corrects it under "Correct the Membership"     |
| The guardian was not taken over               | If this one is right, add them in the profile under "Family"                                                      |
| The consent was not taken over                | If it is right, record it in the profile under "Family"                                                           |
| The primary guardian on record was replaced   | The earlier one is still under "Family". If that person gave consent, check whether the new one has to give it too |

## Back up

A backup is one file with everything in the system. It holds personal data of children, so keep it as safe as the system itself.

1. Make the folder for backups, once.

   ```
   mkdir -p backups
   ```

2. Make a backup. People can go on working meanwhile.

   ```
   docker compose run --rm back-up
   ```

   It answers `Backed up to wbssms-…` with the day and the time in the name.

3. Copy that file from the folder `backups` to the safe place away from this computer. A backup that is only on this computer is lost together with it.

Do this **every day** on which something was entered, and always before an update.

A backup does **not** hold the file `.env` with the key. Keep that one apart, as described above.

So that nobody has to remember it, the computer can make the backup by itself each night at 1 o'clock. Type `crontab -e`, add this line with the real folder of the project, and save. The copy to the other place still has to be made, by you or by a program that your host offers.

```
0 1 * * * cd /the/folder/of/the/project && docker compose run --rm -T back-up >> backups/backups.log 2>&1
```

The next morning, look into the folder. If there is no new file, read `backups/backups.log` or ask a developer.

The system never deletes a backup. The school decides how long they are kept. Remember that someone whose details were corrected still has the old ones in the old backups.

## Restore

Restoring puts the whole system back to the moment of a backup. **Everything that was entered since then is gone**, so agree on it with the officers first.

**On the same computer:**

1. Stop the part that people use. From now on nobody can enter anything.

   ```
   docker compose stop api
   ```

2. Restore, with the name of the file in the folder `backups`:

   ```
   docker compose run --rm restore wbssms-2026-12-24-180000.dump
   ```

   It must answer `Restored`. If it says "Nothing was changed", the present data is still as it was.

3. Start the system again.

   ```
   docker compose up --detach --wait
   ```

4. Check it: sign in with your password and the code from your phone, search for a person whom you know, and open the list of Sessions. Everyone has the password that they had at the time of the backup.

What was in the system before is kept, in case you restored the wrong file. The command says under which name, and how to delete it once all is well. Delete it: it is personal data, and it takes room.

**On a new computer**, because the old one is broken or lost:

1. Install Docker, and put the folder of the project there, with the same version of the system or a newer one.
2. Put your copy of the file `.env` into the folder of the project. It must have the **same `ENCRYPTION_KEY`**. Change `SITE_ADDRESS` if the new computer has another address.
3. Make the folder `backups`, and copy the newest backup into it.
4. Start the empty system with `docker compose up --detach --wait`. Do not create a user.
5. Do steps 1 to 4 from above.

**Try this at least twice a year**, on another computer, with a real backup and your copy of `.env`. Only then do you know that both are good. Delete that system afterwards with `docker compose down --volumes`, and look twice that you are at the other computer.

### If the key is lost

Without the `ENCRYPTION_KEY` from the time of the backup, the backup can still be restored, but some of it can never be read again, by anyone:

| Lost                                                   | What to do                                                                                                                                            |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| The spiritual details of everyone                      | Nothing brings them back                                                                                                                              |
| The codes from the authenticator apps                  | Users sign in with a recovery code and set up two-step sign-in again. If nobody can, see [If nobody can sign in](#if-nobody-can-sign-in)              |
| Printing the same Member Card again                    | Cancel the code on the page of the person under "Card", and print a new card. Cards that are printed already still work at the door until then |

Everything else is there: people, families, Member Numbers, Categories, attendance, reports and passwords.

If a stranger may have seen the key or a backup, ask a developer before you do anything. Do not simply put another key into `.env`, because that is the same as losing it.

## Update

1. Tell the users that the system will be away for some minutes. Choose a time without a Session.
2. Make a backup, and copy it away.
3. Get the new version. If the developer gave you another command, use that one.

   ```
   git pull
   ```

4. Start it. The data is brought up to date by itself.

   ```
   docker compose up --detach --wait
   ```

5. Sign in and look around. Users who had the system open load the page again.

If it does not start, do not try to go back by yourself: an older version cannot always read data that a newer one has changed. Keep the backup, and call a developer. They need the answer of `docker compose ps` and of `docker compose logs --tail 200`.

A developer should bring the system up to date at least every few months, because its parts by others get repairs for security.

## If nobody can sign in

- **One user** forgot the password or lost the phone: a System Administrator helps them on their page under "Users".
- **A System Administrator** was locked out: another System Administrator unlocks them.
- **No System Administrator can sign in**: whoever has this computer gives one of them a new password. Two-step sign-in then has to be set up again. The audit log shows that this was done.

  ```
  docker compose run --rm restore-access almaz
  ```

## Before real data is entered

This list is from the specification of the system. Nobody has done these things yet unless the school has written so here.

- [ ] The school confirms the Member Number format and the age bands (Youth 19–30, Adults 31+).
- [ ] The school gets legal advice on where data may be stored and on guardian consent.
- [ ] Hosting is chosen, with encrypted storage, off-site backups and a tested restore.
- [ ] The fields are compared with the real paper forms, which were not available for this spec.
- [ ] A fluent speaker reviews the Amharic. All of it is a draft until then. The list for the reader is the Excel file [amharic-review.xlsx](amharic-review.xlsx).
- [ ] The original logo artwork is found for printing; the current file is 640 × 640 pixels.

These were added while the system was built:

- [ ] The trial passwords and the trial key are replaced, as in "Start the real system". With the trial key, a stolen copy of the database gives usable card codes and spiritual details.
- [ ] The system that was used for trials is deleted, and the real one starts empty.
- [ ] There are two System Administrators, and the recovery codes of both are locked away.
- [ ] A backup was restored on another computer, with the copy of `.env`.
- [ ] The scanner was tried with a real phone and printed cards, as in [scanner-trial.md](scanner-trial.md).
- [ ] The address of the system opens on every computer and phone of the staff without a warning.
