# Project Doctor

### Will your project run on your teacher's PC?

It works on your computer. Then you send it, and somewhere else a folder is missing, a library was never listed, or the notebook still shows an error. Project Doctor reads your project before you hand it in, gives it a health score out of 100, and tells you what to fix first.

English | [Français](README.fr.md)

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/report.png">
  <img src="docs/demo.gif" width="100%" alt="The report of a project called coffee-shop: 8 out of 100, not ready to hand in, with a weak heartbeat line and the three problems to treat first. Then the command that made it, running in a terminal.">
</picture>

<sub>coffee-shop is a fake project, broken on purpose. The score and the problems are real output.</sub>

## Check your project

Open a terminal in the folder of your project and run:

```
npx --allow-git=root github:Marouane-elfadli/project-doctor --html --open
```

The report opens in your browser. You need [Node.js](https://nodejs.org) 18 or later and [Git](https://git-scm.com), and there is nothing to install or configure.

To check another folder, or to read the result in the terminal only:

```
npx --allow-git=root github:Marouane-elfadli/project-doctor [folder]
```

<sub>npm 12 refuses packages that come from Git unless you allow them. That is what `--allow-git=root` is for.</sub>

## What it finds

| In your project | On your teacher's PC |
|---|---|
| A path like `C:/Users/you/data.csv` | This folder does not exist, and the program stops. |
| A notebook saved with a failed cell | The first thing they see is the error. |
| A data file or a project file that is missing | That part cannot run. |
| A library you import but never listed | They install everything, and it still fails. |
| An API key, a password or a `.env` file | Everyone who gets the project can use it. |

There are 31 checks in all, also for broken JSON, unfinished Git merges, missing tests, broken links in the README, and files that should not be in Git. For each problem you get the place (file and line when there is one), why it matters and how to fix it.

Sending a zip? A private file such as `.env` goes into it, even when Git ignores it. The report tells you when there is one.

It works on any project. The checks on imports and libraries are for Python, Jupyter notebooks and JavaScript.

The same demo project, after the fixes and in a new Git repository:

<img src="docs/healthy.png" width="100%" alt="The report of the repaired coffee-shop project: 100 out of 100, no blocking problem was found by this static check, with six tall and regular heartbeats.">

<details>
<summary>What it looks like in the terminal</summary>

<img src="docs/terminal.png" width="100%" alt="The first part of the text output for coffee-shop: the score, the points of each part, then each problem with its file, its line and its fix.">

</details>

## Use it with Claude Code

```
claude plugin install project-doctor --marketplace Marouane-elfadli/project-doctor
```

Or, inside a session:

```
/plugin marketplace add Marouane-elfadli/project-doctor
/plugin install project-doctor@project-doctor
```

Then ask: "Check my project before I hand it in." Claude runs the same scan, opens the doubtful results to remove false alarms, and explains the problems in your language. It changes nothing until you say yes.

## How the score works

Your project starts with 100 points, split into six parts:

| Secrets | Runs elsewhere | Dependencies | Tests | Docs | Tidy |
|:---:|:---:|:---:|:---:|:---:|:---:|
| 25 | 25 | 15 | 15 | 10 | 10 |

- A critical problem costs 20 points, an important one 8, a minor one 3.
- Each kind of problem costs once, even if it is in twenty files, and a part cannot lose more than its own points.
- With a critical secret, the score cannot go above 40. With any other critical problem, it cannot go above 60.
- A part that makes no sense for your project costs nothing.

| Score | Grade |
|---|---|
| 90 to 100 | A, healthy |
| 75 to 89 | B, good, small care needed |
| 60 to 74 | C, needs treatment |
| 40 to 59 | D, weak |
| 0 to 39 | E, emergency |

## What it cannot do

- It never runs your project. 100 out of 100 means that these checks found nothing, so still try your project from a fresh copy before you hand it in.
- The command does not check Python syntax. In Claude Code, the skill asks Claude to do it.
- JavaScript files that use `import` are not fully checked for syntax.
- It sees a missing file only when its name is written in full in the code, such as `open("data.csv")` or `<img src="logo.png">`. It does not see a name kept in a variable, built with `os.path.join`, or written in CSS (`url()`), JSX or a template.
- It recognises the keys of AWS, GitHub, Google, OpenAI, Anthropic, Slack, Stripe, Hugging Face, npm and Telegram. Keys of other services are found only by the name of their variable.
- A password has no fixed shape, so some are missed: short ones, those made only of letters, those given directly to a function (except the usual database connections) and, outside configuration files, those written without quotes.
- Text files over 1 MB are not read, and only the first 20,000 files are checked. The report says so when it happens.
- It can be wrong. When it is not sure, it says "please check".

To hide a result, add a line to a file named `.projectdoctorignore`: a rule (`no-license`), a path (`old/`), or both (`personal-path scripts/`). The rule names are in the `--json` output. The report always says how many results are hidden.

## Privacy

Everything happens on your computer: no account, no upload, no AI in the command. It does not change your files, and it writes only the report or the badge you ask for. Keys and passwords it finds are masked in every output, so you can send the report to someone.

## Badge and automatic checks

```
npx --allow-git=root github:Marouane-elfadli/project-doctor --badge health.svg
```

This saves the picture. Put it in your README with:

```markdown
[![project health](health.svg)](https://github.com/Marouane-elfadli/project-doctor)
```

It looks like this one, made by running Project Doctor on its own code: ![project health](docs/health.svg)

In a workflow, `--fail-under 75` stops with an error when the score is under 75, and `--json` gives the full result to another program. `--help` lists every option.

## Contributing

Did it miss something, or accuse you of something you did not do? [Open an issue](https://github.com/Marouane-elfadli/project-doctor/issues) with the name of the rule and a small example, without any real key in it.

The code is plain Node.js with no dependency:

```
git clone https://github.com/Marouane-elfadli/project-doctor
cd project-doctor
node --test
node tests/make-sick-project.cjs ../coffee-shop
node skills/project-doctor/scripts/project-doctor.cjs ../coffee-shop
```

The rules are described in [rules.cjs](skills/project-doctor/scripts/lib/rules.cjs). A new rule needs one test that finds the problem and one that stays silent.

If it saved you from a bad surprise, a star helps other students find it.

## Licence

[MIT](LICENSE)
