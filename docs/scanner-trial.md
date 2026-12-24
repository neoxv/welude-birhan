# Trying the scanner with a real phone

The automated tests use a made-up camera. This trial checks what they cannot: a real camera, light, sound and hand. It takes about half an hour. You need the computer with Docker, an Android phone with Chrome, a printer, and one Wi-Fi network for both. Use only made-up people.

## 1. Start the system for the network

A browser gives a page the camera only over HTTPS, so the phone must open the computer by its address in the network.

1. Find the address of the computer. On a Mac: `ipconfig getifaddr en0`. It looks like `192.168.1.20`.
2. In the folder of the project, copy `.env.example` to `.env` if there is no `.env` yet, and set `SITE_ADDRESS` to that address.
3. Start the system: `docker compose up --detach --wait`
4. Create the first System Administrator, unless you have one: `docker compose run --rm setup almaz`

The address may be another one the next day. Then change `SITE_ADDRESS` and start the system again.

## 2. Let the phone trust the computer

The computer signs its own certificate, which no phone knows yet.

1. Copy the certificate out of the system: `docker compose cp proxy:/data/caddy/pki/authorities/local/root.crt welude-birhan.crt`
2. Send the file to the phone, by cable or in a message to yourself.
3. On the phone, open Settings, search for "CA certificate", choose to install one, accept the warning, and choose the file. The phone must have a screen lock.
4. In Chrome on the phone, open `https://` and the address, such as `https://192.168.1.20`. The sign-in page must appear **without** a warning.

If the page does not open at all: are both on the same Wi-Fi, and not on a guest network? Does the firewall of the computer let Docker accept connections?

## 3. Prepare a Session

On the computer, open the same `https://` address. The browser there warns about the certificate, which you can accept for this trial.

1. Sign in as the System Administrator. The first time, the system asks for two-step sign-in, so have an authenticator app ready on any phone. Then create a user with the role HR Officer and one with the role Attendance Operator.
2. As the HR Officer, register three made-up people and print their cards (Member Cards). Print at 100%, not "fit to page".
3. On the page of one of them, use "Cancel the code", but keep the printed card.
4. Create a Program that is open to everyone, set up a Session for today that starts in about 10 minutes, and open it.

## 4. Scan

On the phone, sign in as the Attendance Operator, open the Session, tap "Scan cards" and "Start scanning", and allow the camera. Hold the phone in one hand.

| Do this                                                               | This should happen                                                                            |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Hold up a card that works                                             | Green, a tick, "Present", the name, a rising sound, within about a second                     |
| Keep holding it for five seconds                                      | Nothing more                                                                                  |
| Take it away for two seconds and show it again                        | Amber, "Already recorded at" with the first time, another sound. "Present" still counts one   |
| Hold up the cancelled card                                            | A red frame, a cross, "Not checked in", the reason and the name, a low sound                  |
| Hold up any other QR code, such as one on a package                   | A red frame, "This is not a Member Card of the school"                                        |
| Lay two cards side by side                                            | "Several codes are in sight", and nobody is scanned                                           |
| Turn on flight mode, then hold up the third card                      | "Not confirmed" and never a green result. The top says "No connection"                        |
| Turn flight mode off, wait for "Connected", and show that card again  | Green                                                                                         |
| Tap "Check in by name"                                                | One tap opens the search. "Back to scanning" starts the camera again                          |
| Lock the phone, wait a minute and unlock it                           | The camera works again, if necessary after "Try again"                                        |
| Tap "Light" in a dark room, if the button is there                    | The light goes on and off                                                                     |
| Wait until 15 minutes after the start, and scan someone new           | "Late" instead of "Present"                                                                   |

Also look at these:

- Can you reach the buttons at the bottom with the thumb of the hand that holds the phone?
- Can you tell the results apart by the sound alone, and in bright sunlight?
- Does a worn or bent card, or one in a plastic cover, scan? From how far away?
- Does the phone become hot or slow after ten minutes?

Write down the model of the phone, the versions of Android and Chrome, and whatever was different from the table. That is what the last open point of issue #19 needs.

## 5. Clean up

1. On the phone, remove the certificate: Settings, search for "User certificates", choose it and remove it. Whoever has this computer could otherwise pretend to be any website for this phone.
2. Delete `welude-birhan.crt`. To remove the trial system with everything in it: `docker compose down --volumes`. **Never do this on a system with real data.**
