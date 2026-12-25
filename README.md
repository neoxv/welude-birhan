# WBSSMS

The register and attendance system of the Welude Birhan Sunday School. Staff register Learners and Members, print Member Cards, and record attendance by scanning the cards with a phone. The interface is in English and Amharic, with Ethiopian dates.

**New here? Start with the [walkthrough](docs/walkthrough.md).** It shows how to set up a trial with a made-up school, and for every feature what it does and how to try it.

## Try it

Needs Docker. Use made-up people only.

```
docker compose up --detach --wait
docker compose run --rm fill almaz 500
```

Then open `https://localhost` and sign in as `almaz` with the password that you typed. The walkthrough explains the rest, and how to delete the trial afterwards.

## Documents

| Document                                                 | For                                                             |
| -------------------------------------------------------- | --------------------------------------------------------------- |
| [docs/how-to-use.md](docs/how-to-use.md)                 | Staff: how to sign in and do the most common tasks              |
| [docs/how-to-use.am.md](docs/how-to-use.am.md)           | The same in Amharic, a draft until a fluent speaker has read it |
| [docs/walkthrough.md](docs/walkthrough.md)               | Everyone: setup, roles, and every feature with steps to test it |
| [docs/running-the-system.md](docs/running-the-system.md) | Whoever runs the real system: start, backup, restore, update    |
| [docs/scanner-trial.md](docs/scanner-trial.md)           | The trial of the scanner with a real phone                      |
| [docs/specs/version-1.md](docs/specs/version-1.md)       | What version 1 must do                                          |
| [GLOSSARY.md](GLOSSARY.md)                               | The words of the school, such as Learner, Member and Session    |
| [CONTRIBUTING.md](CONTRIBUTING.md)                       | Developers: commands, layout and conventions                    |
| [docs/adr/](docs/adr/)                                   | Decisions that are hard to change                               |

Do not enter real people before everything on the list "Before real data is entered" in [docs/running-the-system.md](docs/running-the-system.md) is done.
