'use strict';
// Python names: what comes with Python, and packages whose install name differs from their import name.

const STDLIB = new Set((
  '__future__ __main__ abc aifc annotationlib antigravity argparse array ast asynchat asyncio asyncore atexit audioop base64 bdb binascii binhex bisect '
  + 'builtins bz2 cProfile calendar cgi cgitb chunk cmath cmd code codecs codeop collections colorsys compileall compression concurrent configparser '
  + 'contextlib contextvars copy copyreg crypt csv ctypes curses dataclasses datetime dbm decimal difflib dis distutils doctest email encodings ensurepip '
  + 'enum errno faulthandler fcntl filecmp fileinput fnmatch formatter fractions ftplib functools gc genericpath getopt getpass gettext glob graphlib grp '
  + 'gzip hashlib heapq hmac html http idlelib imaplib imghdr imp importlib inspect io ipaddress itertools json keyword lib2to3 linecache locale logging '
  + 'lzma macpath mailbox mailcap marshal math mimetypes mmap modulefinder msilib msvcrt multiprocessing netrc nis nntplib nt ntpath nturl2path numbers '
  + 'opcode operator optparse os ossaudiodev parser pathlib pdb pickle pickletools pipes pkgutil platform plistlib poplib posix posixpath pprint profile '
  + 'profiling pstats pty pwd py_compile pyclbr pydoc pydoc_data pyexpat queue quopri random re readline reprlib resource rlcompleter runpy sched secrets '
  + 'select selectors shelve shlex shutil signal site smtpd smtplib sndhdr socket socketserver spwd sqlite3 ssl stat statistics string stringprep struct '
  + 'subprocess sunau symbol symtable sys sysconfig syslog tabnanny tarfile telnetlib tempfile termios textwrap this threading time timeit tkinter token '
  + 'tokenize tomllib trace traceback tracemalloc tty turtle turtledemo types typing unicodedata unittest urllib uu uuid venv warnings wave weakref '
  + 'webbrowser winreg winsound wsgiref xdrlib xml xmlrpc zipapp zipfile zipimport zlib zoneinfo '
).trim().split(' '));

// import name: [install name, other packages that also provide it]
// These names come from the scanned project, so the tables have no inherited key such as "constructor".
const ALIASES = {
  __proto__: null,
  cv2: ['opencv-python', 'opencv-python-headless', 'opencv-contrib-python', 'opencv-contrib-python-headless'],
  sklearn: ['scikit-learn'], skimage: ['scikit-image'], PIL: ['pillow'], yaml: ['pyyaml'], bs4: ['beautifulsoup4'],
  dotenv: ['python-dotenv'], imblearn: ['imbalanced-learn'], shapefile: ['pyshp'], fitz: ['pymupdf'],
  docx: ['python-docx'], pptx: ['python-pptx'], Crypto: ['pycryptodome', 'pycrypto'], Cryptodome: ['pycryptodomex'],
  serial: ['pyserial'], jwt: ['pyjwt'], dateutil: ['python-dateutil'], psycopg2: ['psycopg2-binary', 'psycopg2'],
  MySQLdb: ['mysqlclient'], mysql: ['mysql-connector-python'], faiss: ['faiss-cpu', 'faiss-gpu'], mpl_toolkits: ['matplotlib'],
  pylab: ['matplotlib'], pkg_resources: ['setuptools'], kafka: ['kafka-python', 'kafka-python-ng'], attr: ['attrs'],
  jose: ['python-jose'], multipart: ['python-multipart'], magic: ['python-magic'], telegram: ['python-telegram-bot'],
  discord: ['discord-py', 'py-cord'], OpenSSL: ['pyopenssl'], nacl: ['pynacl'], usb: ['pyusb'], wx: ['wxpython'], git: ['gitpython'],
  zmq: ['pyzmq'], umap: ['umap-learn'], community: ['python-louvain'], tabula: ['tabula-py'], gi: ['pygobject'], cairo: ['pycairo'],
  win32com: ['pywin32'], win32api: ['pywin32'], win32con: ['pywin32'], win32gui: ['pywin32'], win32file: ['pywin32'], pythoncom: ['pywin32'], pywintypes: ['pywin32'],
  tensorflow: ['tensorflow', 'tensorflow-cpu', 'tensorflow-gpu', 'tensorflow-macos'], keras: ['keras', 'tensorflow'],
  speech_recognition: ['speechrecognition'], vlc: ['python-vlc'], OpenGL: ['pyopengl'], slugify: ['python-slugify'], airflow: ['apache-airflow'],
  pyflink: ['apache-flink'], bson: ['pymongo'], gridfs: ['pymongo'], osgeo: ['gdal'], Bio: ['biopython'], Orange: ['orange3'], markdown_it: ['markdown-it-py'], socketio: ['python-socketio'],
  engineio: ['python-engineio'], rest_framework: ['djangorestframework'], corsheaders: ['django-cors-headers'], environ: ['django-environ'],
  OpenEXR: ['openexr'], sentence_transformers: ['sentence-transformers'], markdown: ['markdown'], flask_sqlalchemy: ['flask-sqlalchemy'],
  wtforms: ['wtforms', 'flask-wtf'],
};

// Installed together with another package: it works, but it is safer to list it.
const COMES_WITH = {
  __proto__: null,
  numpy: ['pandas', 'scikit-learn', 'scipy', 'matplotlib', 'tensorflow', 'xgboost', 'opencv-python', 'seaborn'],
  pandas: ['seaborn', 'streamlit', 'geopandas'], scipy: ['scikit-learn', 'xgboost'], joblib: ['scikit-learn'], matplotlib: ['seaborn'],
  werkzeug: ['flask'], jinja2: ['flask', 'fastapi'], click: ['flask', 'uvicorn'], starlette: ['fastapi'], pydantic: ['fastapi'],
  sqlalchemy: ['flask-sqlalchemy'],
};

// Modules given by the program that runs the script (Jupyter, Blender, a microcontroller...).
const HOSTED = new Set(['IPython', 'bpy', 'maya', 'unreal', 'hou', 'nuke', 'gdb', 'lldb', 'arcpy', 'machine', 'micropython', 'google']);

module.exports = { STDLIB, ALIASES, COMES_WITH, HOSTED };
