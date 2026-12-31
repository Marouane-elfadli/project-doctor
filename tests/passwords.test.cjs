'use strict';
// Passwords have no fixed shape: these tests keep the ones we know how to see, and the look-alikes to leave alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const { diagnose } = require('../skills/project-doctor/scripts/lib/diagnose.cjs');
const { FAKE, noise, project } = require('./helpers.cjs');

const P = FAKE.password;
const AWS_SECRET = noise(40, 61);
const passwords = (files) => diagnose(project(files)).findings.find(({ id }) => id === 'password-in-code');
const speaks = (name, text, note) => {
  const finding = passwords({ [name]: text });
  const lines = text.split('\n');
  const at = lines.findIndex((line) => line.includes(P) || line.includes(AWS_SECRET)) + 1;
  assert.deepEqual(finding?.places, [{ file: name, line: at, note: /[(]/.test(note) ? note : `variable ${note}` }], `${name}: ${lines[at - 1].slice(0, 30)}`);
  assert.equal(finding.confidence, 'likely');
};
const silent = (name, text) => assert.equal(JSON.stringify(passwords({ [name]: text })?.places), undefined, `${name}: ${text}`);

test('configuration files: values without quotes are read', () => {
  speaks('application.properties', `spring.datasource.username=root\nspring.datasource.password=${P}\n`, 'spring.datasource.password');
  speaks('application.yml', `spring:\n  datasource:\n    password: ${P} # local\n`, 'password');
  speaks('config.ini', `[db]\npassword = ${P}\n`, 'password');
  speaks('docker-compose.yml', `services:\n  db:\n    environment:\n      MYSQL_ROOT_PASSWORD: ${P}\n`, 'MYSQL_ROOT_PASSWORD');
  speaks('compose.yaml', `environment:\n  - MYSQL_USER=root\n  - "DB_PASS=${P}"\n`, 'DB_PASS');
  speaks('Dockerfile', `FROM mysql\nENV MYSQL_ROOT_PASSWORD=${P}\n`, 'MYSQL_ROOT_PASSWORD');
  speaks('Dockerfile', `FROM mysql\nENV PORT=1 MYSQL_ROOT_PASSWORD ${P}\n`.replace('PORT=1 ', ''), 'MYSQL_ROOT_PASSWORD');
  speaks('config.env', `PORT=3000\nAWS_SECRET_ACCESS_KEY=${AWS_SECRET}\n`, 'AWS_SECRET_ACCESS_KEY');
  speaks('web.config', `<add name="x" connectionString="Server=.;Database=db;User Id=sa;Password=${P};" />\n`, 'Password');
  speaks('app.config', `<appSettings>\n<add key="SmtpPassword" value="${P}" />\n`, 'SmtpPassword');
  speaks('hibernate.cfg.xml', `<x>\n<property name="connection.password">${P}</property>\n`, 'connection.password');
  speaks('settings.xml', `<server>\n<password>${P}</password>\n`, 'password');
  speaks('db.properties', `url=jdbc:mysql://localhost/shop?user=root&password=${P}\n`, 'password');
});

test('a name is not confused with the line above it', () => {
  speaks('config.yml', `jwt:\n  secret: "${P}"\n`, 'secret');
  speaks('docker-compose.yml', `environment:\n  MYSQL_ROOT_PASSWORD: "${P}"\n`, 'MYSQL_ROOT_PASSWORD');
  speaks('a.py', `try:\n  password = "${P}"\nexcept: pass\n`, 'password');
  speaks('b.py', `if x:\n\tpassword = "${P}"\n`, 'password');
  speaks('c.py', `password: str = "${P}"\n`, 'password');
});

test('PHP, connections and connection strings are read', () => {
  speaks('wp-config.php', `<?php\ndefine('DB_PASSWORD', '${P}');\n`, 'DB_PASSWORD');
  speaks('conn.php', `<?php\n$pass = '${P}';\n`, '$pass');
  speaks('conn.php', `<?php\n$c = mysqli_connect('localhost', 'root', '${P}', 'db');\n`, 'in mysqli_connect()');
  speaks('conn.php', `<?php\n$c = new PDO("mysql:host=localhost;dbname=shop", "root", "${P}");\n`, 'in new PDO()');
  speaks('Db.java', `class Db {\nConnection c = DriverManager.getConnection(URL, "root", "${P}");\n`, 'in DriverManager.getConnection()');
  speaks('mail.py', `import smtplib\nserver.login("shop@example.com", "${P}")\n`, 'in login()');
  speaks('mail.js', `const auth = {\n user: "shop", pass: "${P}" }\n`, 'pass');
  speaks('Db.cs', `class Db {\nstring c = "Server=.;Database=db;User Id=sa;Password=${P};";\n`, 'Password');
  speaks('db.py', `import psycopg2\nc = psycopg2.connect("dbname=shop user=sara password=${P}")\n`, 'password');
  speaks('appsettings.json', `{\n"Default": "Server=.;Database=db;User Id=sa;Password=${P};" }`, 'Password');
});

test('a password known only by its place needs no digit', () => {
  assert.equal(passwords({ 'a.php': '<?php\nmysqli_connect("localhost", "root", "azerty");' }).total, 1);
  for (const value of ['', 'root', 'password', '$pass', 'your_password']) silent('a.php', `<?php mysqli_connect("localhost", "root", "${value}", "db");`);
  silent('a.php', '<?php mysqli_connect($host, $user, $password, $db); new PDO($dsn, $user, getenv("DB_PASS"));');
});

test('configuration files: empty values, placeholders and settings stay silent', () => {
  silent('application.properties', 'a.password=\nb.password=${DB_PASSWORD}\nc.password=changeme\nd.password=#{vault1}\ne.password=@pass1@\nf.password=ENC(abc123==)\nlogin.password=Mot de passe 1\nerror.password=Invalid1!\n# g.password=abc123!x\n');
  silent('application.yml', 'password: ${DB_PASSWORD:}\npassword: "{{ vault_1 }}"\ntoken: ${{ secrets.TOKEN_1 }}\npassword: !vault |\nsecret: *shared_1\npassword_file: /run/secrets/db1\ntoken: bert-base-uncased-v2\nnext_token: abc12345\nsecretKeyRef:\n  key: password1\napi_key: <your key 1>\npassword:\n  type: string1\ntoken: 3600000\npassword: root # 12345\n');
  silent('docker-compose.yml', 'MYSQL_ROOT_PASSWORD: root\nMYSQL_PASSWORD_FILE: /run/secrets/db1\nMYSQL_ALLOW_EMPTY_PASSWORD: "yes"\nPOSTGRES_PASSWORD: ${PG_1}\n');
  silent('web.config', '<add name="x" connectionString="Server=.;Integrated Security=true;Password=;" /><add key="Password" value="" /><add key="Token" value="#{token1}#" />');
  silent('pom.xml', '<password>${env.PASS1}</password><token>\n</token><property name="password"></property>');
  silent('messages_fr.properties', `login.password=${P}\n`);
  silent('.env.example', `DB_PASSWORD=${P}\n`);
});

test('code: a name without quotes around its value is not a password', () => {
  silent('a.py', 'password = other.value1\nlogin(user=user1, password=pass_1)\ntoken = tokens[1]');
  silent('a.js', 'user=u1;password=p1.value2;run(x)');
  silent('a.php', '<?php $password = $_POST["pwd1"]; define("PASS_MIN_LENGTH", "12345678");');
  silent('a.sh', 'PASSWORD=$1\nTOKEN=$(cat token1.txt)');
});

test('messages, labels and names of models are not passwords', () => {
  silent('a.py', 'errors["password"] = "Obligatoire!"\nerrors.password = \'Zone_vide_1!\'\nmessages = {"mdp": "Mot_de_passe?"}\nerrors = {"password": "Required!", "token": "invalid_token_1"}');
  silent('a.py', 'token = "bert-base-uncased-v2"\ntoken = "word2vec-300"\nACCESS_TOKEN = "access_token_v2"\ntoken = "auth/token2"\nbypass = "maybe-1234"');
  silent('a.js', 'const e = {password:\'Required!\'}; const l = {password:\'Password*\', token:"user_token_1"}; setErrors({password:\'Min.8_caractères!\'})');
});

test('real passwords next to those look-alikes are still found', () => {
  for (const line of [`password = "${P}"`, `token = "${noise(24, 62)}"`, `errors = 1; password = "${P}"`, `console.error("x"); const password = "${P}"`, 'password = "Sunshine2024"', 'secret = "coffee-shop-2024"']) {
    assert.equal(passwords({ 'a.js': line })?.total, 1, line.slice(0, 40));
  }
});

test('stays fast on hostile configuration', () => {
  const pieces = ['password=', '"server=', "define('", 'mysqli_connect(a,', '<a>', '<a name="password" value="', 'x.login(', 'password: ', 'ENV A=1 ', ' src="', "'user=;", '- "', '="password=1a;'];
  for (const name of ['a.yml', 'a.config', 'a.php', 'Dockerfile', 'a.html']) {
    for (const [end, label] of [['', 'one line'], ['\n', 'many lines']]) {
      const files = Object.fromEntries(pieces.map((piece, i) => [`d${i}/${name}`, (piece + end).repeat(Math.floor(900000 / (piece.length + end.length)))]));
      const started = Date.now();
      diagnose(project(files));
      assert.ok(Date.now() - started < 15000, `${name}, ${label}: ${Date.now() - started} ms`);
    }
  }
});
