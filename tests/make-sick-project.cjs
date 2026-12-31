'use strict';
// Creates a small fake project with many problems, for the tests and for the pictures of the README.
// Every secret in it is fake and is built at run time.
//   node tests/make-sick-project.cjs [new-folder]
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { FAKE, git, noise, notebook, write } = require('./helpers.cjs');

const list = (name, rows) => `${name} = [\n${Array.from({ length: rows }, (_, i) => `    ${i},`).join('\n')}\n]\n`;

function makeSickProject(root) {
  if (fs.existsSync(root) && fs.readdirSync(root).length) throw new Error('This folder is not empty. Give the name of a new one.');
  write(root, {
    'README.md': '# Coffee Shop\n\nOrders, stock and sales forecast for a small coffee shop, made for a school project.\nThe page shows the menu, the server saves each order, and the notebook predicts how much coffee to buy next week.\n\n![The menu](docs/Menu.png)\n\nSee the [setup guide](docs/setup.md).\n',
    'docs/menu.png': 'not a real picture',
    'src/orders.py': `import json\nimport os\nimport pandas as pd\nimport cv2\nfrom sklearn.linear_model import LinearRegression\n\nPAYMENT_KEY = "${FAKE.stripe}"\nMENU = "C:/Users/julie/Desktop/coffee/menu.json"\nMAIL = os.environ["COFFEE_MAIL"]\n\n\ndef load_sales():\n    return pd.read_csv("data/sales.csv")\n\n\n${list('PRICES', 60)}`,
    'src/stock.py': `import numpy as np\n\ndb_password = "${FAKE.password}"\n\n\ndef remaining(stock, sold):\n    return np.maximum(0, stock - sold)\n\n\n${list('STOCK', 60)}`,
    'src/server.js': `const express = require('express');\nconst { menu } = require('./menu.js');\nconst app = express();\napp.get('/', (req, res) => res.json(menu));\napp.listen(3000);\n`,
    'package.json': `${JSON.stringify({ name: 'coffee-shop', version: '1.0.0', scripts: { start: 'node src/server.js' }, dependencies: { express: '^5.1.0' } }, null, 2)}\n`,
    'requirements.txt': 'pandas\nnumpy\nmatplotlib==3.10.0\n',
    'config/shop.json': '{\n  "name": "Coffee Shop",\n  "open": "08:00"\n  "close": "18:00"\n}\n',
    'forecast.ipynb': notebook([
      { source: ['import pandas as pd\n', 'sales = pd.DataFrame({"day": [1, 2], "cups": [80, 95]})'] },
      { source: ['model.fit(sales[["day"]], sales["cups"])\n', 'model.predict([[3]])'], outputs: [{ output_type: 'error', ename: 'NameError', evalue: "name 'model' is not defined", traceback: ['----> 1 model.fit(sales[["day"]], sales["cups"])'] }] },
    ]),
    '.env': `COFFEE_MAIL=orders@coffee-shop.example\nMAP_API_KEY=${noise(24, 50)}\n`,
    'src/orders - Copy.py': 'print("old version")\n',
    'node_modules/express/index.js': 'module.exports = () => ({});\n',
  });
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', '-f', '.');
  git(root, 'commit', '-q', '-m', 'First version');
  return root;
}

if (require.main === module) {
  const root = path.resolve(process.argv[2] || path.join(os.tmpdir(), `project-doctor-demo-${Date.now()}`, 'coffee-shop'));
  console.log(makeSickProject(root));
}

module.exports = { makeSickProject };
