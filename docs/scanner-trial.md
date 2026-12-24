# Trying the scanner with a real phone

The automated tests use a made-up camera. This trial checks what they cannot: a real camera, light, sound and hand. It takes about an hour, of which the computer needs some minutes for itself.

You need:

- the computer with the project on it, connected to the internet. The steps are for a Mac
- the program Docker Desktop, installed and running
- an Android phone with Chrome and a screen lock, and the cable that connects it to the computer
- an authenticator app on any phone, such as Google Authenticator
- a printer
- one Wi-Fi network that both the computer and the phone are on

Use only made-up people.

Some steps are commands. Open the program Terminal, copy a command from a grey box into it, and press Enter. Wait until the command has finished before you go on.

## 1. Start the system for the network

A phone gives a page its camera only at a secure address, so the computer has to be known by its address in the network.

1. In Terminal, go to the folder of the project: type `cd` and a space, drag the folder from the Finder into the window, and press Enter. Stay in this window for all other commands.
2. Find the address of the computer. The answer looks like `192.168.1.20`; write it down.

   ```
   ipconfig getifaddr en0
   ```

   If there is no answer, look in System Settings, Wi-Fi, "Details" of your network, at "IP address".

3. Make the file with the settings, and open it. The first command keeps a file that is there already.

   ```
   cp -n .env.example .env
   open -e .env
   ```

   In the line `SITE_ADDRESS=localhost`, put the address in place of `localhost`, such as `SITE_ADDRESS=192.168.1.20`. Save the file and close it.

4. Start the system. The first time this takes several minutes.

   ```
   docker compose up --detach --wait
   ```

   If it says that a "port is already allocated", another program uses the same connection. Stop that program, or ask a developer.

5. Create the first user, here with the name `almaz`. Choose a password of at least 12 characters. Nothing appears while you type it.

   ```
   docker compose run --rm setup almaz
   ```

   If it answers that there already is a System Administrator, sign in as that user instead.

The address may be another one the next day. Then do steps 2 to 4 again. The certificate below stays the same.

## 2. Let the phone trust the computer

The computer vouches for itself, which no phone accepts without being told. For this it needs a small file, a certificate.

1. Copy the certificate out of the system. It is then in the folder of the project, with the name `welude-birhan.crt`.

   ```
   docker compose cp proxy:/data/caddy/pki/authorities/local/root.crt welude-birhan.crt
   ```

2. Send this file to the phone, for example in an e-mail to yourself, and save it there among the downloads.
3. On the phone, open Settings and search for "CA certificate". Choose it, accept the warning with "Install anyway", and choose the file. On some phones it is under Security, "More security settings", "Install from phone storage".
4. In Chrome on the phone, type `https://` and the address, such as `https://192.168.1.20`. The page for signing in must appear, **without** a warning.

If the page does not open at all, check that both are on the same Wi-Fi and that it is not a network for guests. On the computer, look in System Settings, Network, Firewall: it must let Docker receive connections.

If there is a warning, the certificate is not installed. Do not go past the warning: do step 3 again.

## 3. Prepare a Session

Do this on the computer, in Chrome, at the same `https://` address. Here the browser does warn. For this trial, choose "Advanced" and then "Proceed".

1. Sign in as the user from part 1. The first time, the page asks you to set up two-step sign-in. Scan the code on the screen with the authenticator app, and type the 6 digits that the app shows. Then the page shows recovery codes; for a trial you do not need them.
2. In the menu, open "Users". Add two users with "Add a user", and give each a role with "Grant the role": one is **HR Officer** and the other **Attendance Operator**. Write down their names and passwords.
3. Sign out, and sign in as the HR Officer.
4. In the menu, open "Register of people", and register three made-up people. Choose birth dates that make them older than 18, because a child also needs a guardian. If the page asks whether someone is the same person as another, they are not.
5. Print one card for each: open the person, then "Card", then "Print the card". The card is a PDF file among the downloads. Print it at its actual size (100%), **not** "fit to page". Write **A**, **B** and **C** on the back.
6. Now cancel the code of card C, as if it were lost: on the page of that person under "Card", open **"The card is lost"** and then choose **"Cancel the code"**. Keep the printed card C.
7. On the same page choose "Print the card" again. This is the new card of the same person. Print it, and write **new C** on it.
8. In the menu, open "Programs", type a name such as "Trial", leave "Open to everyone", and choose "Create the Program".
9. In the menu, open "Sessions" and then "Set up Sessions". Choose the Program, today, and a time about 15 minutes from now. The time is that of the 24-hour clock in Addis Ababa, not of the Ethiopian clock: 3 in the morning on the Ethiopian clock is 09:00. Type any place, and choose "Set up".
10. Open the new Session from the list, and choose "Open the Session".

## 4. Scan

On the phone, sign in as the Attendance Operator. Open the menu, "Sessions", and the Session. Tap "Scan cards" and then "Start scanning", and allow the camera. Turn the sound up. Hold the phone in one hand.

Do these in this order:

| Do this                                                             | This should happen                                                                                                                       |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Hold up card A                                                      | Green, a tick, "Present", the name, a rising sound, within about a second                                                                |
| Keep holding it for ten seconds                                     | The green stays, and nothing else happens                                                                                                |
| Take it away                                                        | After about four seconds the green goes and the page says "Show a card." Below it, the list "Last scans" has the scan with its time |
| Show card A again                                                   | Amber, "Already recorded at" with the first time, another sound. "Present" still counts one                                              |
| Hold up card C, which you cancelled                                 | A red frame, a cross, "Not checked in", the reason and the name, a low sound                                                             |
| Hold up the new C                                                   | Green                                                                                                                                    |
| Hold up the old C once more                                         | Amber, "Already recorded at", and "This card is no longer valid."                                                                        |
| Hold up another QR code, such as one on a package                   | A red frame, "This is not a Member Card of the school"                                                                                   |
| Lay two cards side by side                                          | "Several codes are in sight", and nobody is scanned                                                                                      |
| Cover the middle of a code with a coin, and hold it up              | After two seconds "This code cannot be read.", and no name                                                                               |
| Show nothing for a quarter of a minute                              | "Is a card not read?" with advice on how to hold it                                                                                      |
| Show card A, then turn on flight mode                               | The result goes at once. The top says "No connection"                                                                                    |
| Still in flight mode, hold up card B                                | "Not confirmed", and never a green result                                                                                                |
| Turn flight mode off, wait for "Connected", and show card B again   | Green                                                                                                                                    |
| Tap "Check in by name"                                              | One tap opens the search. "Back to scanning" starts the camera again                                                                     |
| Lock the phone, wait a minute and unlock it                         | The camera works again, if necessary after "Try again"                                                                                   |
| Tap "Light" in a dark room, if the button is there                  | The light goes on and off                                                                                                                |

For "Late", set up another Session of the same Program on the computer, with a time 20 minutes ago, and open it. Card A now gives "Late" there.

If a scan does not do what the table says, write down what you saw instead and go on with the next one.

Also look at these:

- Can you reach the buttons at the bottom with the thumb of the hand that holds the phone?
- Can you tell the results apart by the sound alone, and in bright sunlight?
- Is four seconds enough to read a result?
- If the next card is already there while the page says "Checking…", can you still see the first result before the second one comes? It stays for at least 0.8 seconds.
- Does a worn or bent card, or one in a plastic cover, scan? From how far away?
- Does the phone become hot or slow after ten minutes?

Write down the model of the phone, the versions of Android and Chrome (both are in Settings), and whatever was different from the table. That is what the last open point of issue #19 needs.

## 5. Clean up

1. On the phone, remove the certificate: in Settings search for "User certificates" (on some phones "User credentials"), choose it and remove it. Whoever has this computer could otherwise pretend to be any website for this phone. Delete the downloaded file too.
2. On the computer, delete `welude-birhan.crt` and the PDF files with the cards.
3. Stop the system and delete everything in it. **Never do this on a system with real data.**

   ```
   docker compose down --volumes
   ```

4. Open `.env` as in part 1 and set `SITE_ADDRESS` back to what it was.
