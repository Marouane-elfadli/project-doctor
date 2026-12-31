'use strict';
// The words of the 31 rules. The code that finds them is in checks.cjs and dependencies.cjs.
// likely: the tool cannot be sure, so the reports say "please check".

const RULES = {
  // Secrets
  'secret-in-code': {
    category: 'secrets', title: 'A secret key is written in a file',
    why: 'Anyone who sees this file can use the key as if they were you. Robots search GitHub for them all day.',
    fix: 'Cancel this key on the site that gave it, make a new one, and read it from a .env file that Git ignores.',
  },
  'password-in-code': {
    category: 'secrets', title: 'A password may be written in the code', likely: true,
    why: 'A password in the code is shared with everyone who gets the project.',
    fix: 'Move the value to a .env file that Git ignores, and read it by its name.',
  },
  'env-committed': {
    category: 'secrets', title: 'The private .env file is saved in Git',
    why: 'This file is made for secrets. In Git, it travels with every copy of the project.',
    fix: 'Run "git rm --cached .env", add .env to .gitignore, then change every key and password that was in it.',
  },
  'key-file-committed': {
    category: 'secrets', title: 'A private key file is saved in Git',
    why: 'Whoever has this file can open the door it was made for.',
    fix: 'Remove it from Git with "git rm --cached", add it to .gitignore, and replace the key.',
  },
  'private-file': {
    category: 'secrets', title: 'A private file with real keys is in the folder',
    why: 'If you send or zip this folder, everyone who gets it can use these keys and passwords.',
    fix: 'Take this file out before you send or zip the folder. If someone already has it, change every key and password that is in it.',
  },
  'secret-in-history': {
    category: 'secrets', title: 'A secret file is still in the old Git versions',
    why: 'Deleting a file does not remove it from the history: anyone can go back and read it.',
    fix: 'Change every key and password that was in this file. Deleting it is not enough.',
  },

  // Runs elsewhere
  'merge-conflict': {
    category: 'runs', title: 'A Git merge was not finished',
    why: 'The marker lines left in the file stop it from working.',
    fix: 'Keep the right version and delete the lines that start with <<<<<<<, ======= and >>>>>>>.',
  },
  'broken-syntax': {
    category: 'runs', title: 'A file cannot be read by the computer',
    why: 'One wrong character stops the whole file from working.',
    fix: 'Open the file at this line and correct it: look for a missing comma, quote or bracket just before.',
  },
  'personal-path': {
    category: 'runs', title: 'The code uses a folder that exists only on one computer',
    why: 'On any other computer, this path does not exist and the program stops.',
    fix: 'Use a path relative to the project, for example "data/file.csv".',
  },
  'missing-import-file': {
    category: 'runs', title: 'The code uses a project file that is missing',
    why: 'The page or the program breaks when it looks for this file.',
    fix: 'Add the file or correct the path. Capital letters count.',
  },
  'missing-data-file': {
    category: 'runs', title: 'The code opens a data file that is missing', likely: true,
    why: 'Someone who gets the project cannot run this part.',
    fix: 'Add the file, or say in the README where to get it and where to put it.',
  },
  'notebook-error': {
    category: 'runs', title: 'A notebook is saved with an error in it',
    why: 'The reader sees a failed cell, and the cells after it may not match the code.',
    fix: 'Fix the cell, use "Restart and Run All", then save.',
  },

  // Dependencies
  'no-dependency-file': {
    category: 'dependencies', title: 'The packages to install are not listed',
    why: 'Nobody else can know what to install to run the project.',
    fix: 'Create this file: ',
  },
  'undeclared-import': {
    category: 'dependencies', title: 'A package is used but not listed',
    why: 'It works on your computer because the package is already there. Elsewhere, the program stops.',
    fix: 'Add to the dependency file: ',
  },
  'local-path-requirement': {
    category: 'dependencies', title: 'A package points to a file on one computer',
    why: 'The installation fails everywhere else.',
    fix: 'Replace the address with name==version.',
  },
  'unpinned-dependencies': {
    category: 'dependencies', title: 'Package versions are not written',
    why: 'In a few months, a new version may change the results or break the project.',
    fix: 'Write the versions you use today, for example numpy==2.1.0. "pip freeze" or "npm ls" shows them.',
  },
  lockfile: {
    category: 'dependencies', title: 'The exact package versions are not locked',
    why: 'Two people who install the project can get different versions.',
    fix: 'Keep exactly one lockfile (such as package-lock.json) next to the package file, and save it in Git.',
  },

  // Tests
  'no-tests': {
    category: 'tests', title: 'There is no automated test',
    why: 'Nothing warns you when a change breaks what worked.',
    fix: 'Write one test for the most important function, then add one each time you fix a bug.',
  },
  'focused-test': {
    category: 'tests', title: 'Only some tests are running',
    why: 'A ".only" left in the tests silently skips all the others.',
    fix: 'Remove ".only" (or the f of "fit" and "fdescribe") so that every test runs.',
  },
  'no-test-command': {
    category: 'tests', title: 'Tests exist, but no command starts them',
    why: 'Other people, and robots, do not know how to run them.',
    fix: 'Add a "test" script to package.json, for example "node --test".',
  },
  'no-ci': {
    category: 'tests', title: 'The tests do not run by themselves on GitHub',
    why: 'A broken change can be published without anyone noticing.',
    fix: 'Add a GitHub Actions file in .github/workflows that runs the tests at each push.',
  },

  // Docs
  'no-readme': {
    category: 'docs', title: 'There is no README',
    why: 'A visitor cannot know what the project does or how to start it.',
    fix: 'Create README.md: what it is, how to install it, how to run it.',
  },
  'thin-readme': {
    category: 'docs', title: 'The README does not say how to start',
    why: 'The first question of every visitor is: how do I run it?',
    fix: 'Add the exact commands to install and start the project.',
  },
  'broken-link': {
    category: 'docs', title: 'A link or an image in the documents is broken',
    why: 'The reader gets an error page or an empty picture.',
    fix: 'Correct the path. On GitHub, capital letters count.',
  },
  'env-undocumented': {
    category: 'docs', title: 'A setting is needed but not explained', likely: true,
    why: 'Without it the program may stop, and nobody else knows that it exists.',
    fix: 'Add its name to .env.example, without its value.',
  },
  'no-license': {
    category: 'docs', title: 'There is no licence',
    why: 'Without a licence, nobody has the right to reuse the code.',
    fix: 'Add a LICENSE file. MIT is a common and simple choice.',
  },

  // Tidy
  'junk-committed': {
    category: 'tidy', title: 'Files that a computer can rebuild are saved in Git',
    why: 'They make the project heavy and slow to download, and they cause conflicts.',
    fix: 'Run "git rm -r --cached" on each of them, and add their names to .gitignore.',
  },
  'gitignore-gaps': {
    category: 'tidy', title: 'Private or heavy files are not protected by .gitignore',
    why: 'The next "git add ." will save them in Git.',
    fix: 'Add these names to .gitignore.',
  },
  'huge-file': {
    category: 'tidy', title: 'A file is too big for GitHub',
    why: 'GitHub refuses any file over 100 MiB and warns above 50 MiB.',
    fix: 'Give a download link in the README, or use Git LFS.',
  },
  'leftover-copies': {
    category: 'tidy', title: 'Old copies are left in the project',
    why: 'Nobody knows which version is the right one.',
    fix: 'Delete them once the project is in Git: Git keeps the old versions.',
  },
  'no-own-git': {
    category: 'tidy', title: 'The project does not use Git',
    why: 'You cannot go back to a version that worked.',
    fix: 'Run "git init" in this folder, then make a first commit.',
  },
};

module.exports = { RULES };
