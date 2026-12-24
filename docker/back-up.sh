#!/bin/sh
# Writes everything in the database into one file in the folder for backups: docker compose run --rm back-up
# The system can be used meanwhile. The file holds personal data of children, so keep it as safe as the system.
set -eu
umask 077
# The time in Addis Ababa, so that whoever looks for a backup finds it by the clock on the wall.
name="wbssms-$(TZ=EAT-3 date +%Y-%m-%d-%H%M%S).dump"
unfinished="/backups/$name.unfinished"
trap 'rm -f "$unfinished"' EXIT

pg_dump --format=custom --file="$unfinished"
# A file that cannot be read again is no backup.
pg_restore --file=/dev/null "$unfinished"
# For whoever the folder belongs to, who has to copy it, and not for the account in this container.
chown "$(stat -c %u:%g /backups)" "$unfinished"
mv "$unfinished" "/backups/$name"
echo "Backed up to $name ($(du -h "/backups/$name" | cut -f1)). Copy it to another place, away from this computer."
