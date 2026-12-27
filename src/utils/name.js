// name.js
// LCC.js Namer

// This program's purpose is to check for a name.nnn file.
// If it exists, it reads the name from the file to use.
// If name.nnn does not exist, this program prompts the
// user for their name, creates the name.nnn file, and
// saves the name inside of it.
//
// Oracle LCC resolves name.nnn relative to the current working directory,
// not relative to the input .a/.e/.o file location. LCC.js keeps the same
// behavior so direct CLI use and oracle-driven tests stay aligned.
// This program asks t he user for their name in the 
// format "LastName, FirstName MiddleInitial"

const fs = require('fs');
const { fatalExit } = require('./cliExit');
const newline = (typeof process !== 'undefined' && process.platform === 'win32') ? '\r\n' : '\n';
const prompt = `Enter familyname, firstname middleinitial (if any)${newline}`;

function readLineFromStdin() {
  let input = '';
  let buffer = Buffer.alloc(1);
  let fd = process.stdin.fd;

  while (true) {
    try {
      let bytesRead = fs.readSync(fd, buffer, 0, 1, null);
      if (bytesRead === 0) {
        // EOF
        break;
      }
      let char = buffer.toString('utf8');
      
      // If it's a carriage return, check for a following newline
      if (char === '\r') {
        // Windows line ending. We should consume the next character if it is '\n'
        let nextBytes = fs.readSync(fd, buffer, 0, 1, null);
        if (nextBytes > 0) {
          let nextChar = buffer.toString('utf8', 0, 1);
          if (nextChar === '\n') {
            // console.log("Next char is newline");
          }
        }
        break;
      }

      // If it's a newline, just break
      if (char === '\n') {
        break;
      }

      input += char;
    } catch (err) {
      if (err.code === 'EAGAIN') {
        // Resource temporarily unavailable, wait a bit and retry
        continue;
      } else {
        throw err;
      }
    }
  }
  return input;
}

/**
 * Returns the user's name for report headers, from `name.nnn` in the current
 * working directory (as LCC does). When the file is missing, asks for the name
 * on the terminal and saves it there. A wrapper-side helper: it reads stdin,
 * writes files and can end the process.
 * @param {string} [inputPath] Ignored; kept for callers (the name file is always
 *   resolved from the working directory).
 * @returns {string} The name (trimmed when read from the file).
 * @throws {Error} Under Jest only, where `fatalExit` throws: when `name.nnn` is
 *   missing and stdin isn't a terminal, or when the typed name is empty. Outside
 *   Jest those cases end the process with exit code 1.
 */
function createNameFile(inputPath) {
  // Match oracle LCC behavior by always resolving name.nnn from cwd.
  // The input path is accepted for API compatibility but intentionally unused.
  void inputPath;
  const nameFile = 'name.nnn';

  // Check if name.nnn already exists
  if (fs.existsSync(nameFile)) {
    return fs.readFileSync(nameFile, 'utf8').trim();
  }

  // name.nnn absent and stdin is not a terminal — fail fast instead of hanging
  if (!process.stdin.isTTY) {
    process.stderr.write(
      'Fatal: name.nnn not found and stdin is not a terminal.\n' +
      'Create a name.nnn file in the working directory to run non-interactively.\n'
    );
    fatalExit('Fatal: name.nnn not found and stdin is not a terminal.', 1);
  }

  // If not, prompt for name
  process.stdout.write(prompt);
  const name = readLineFromStdin();

  // Note: The lcc does not validate that names are properly formatted,
  // but it should make sure that the name is not empty.
  if(name.trim() === '') {
    console.error('Name cannot be empty');
    fatalExit('Name cannot be empty', 1);
  }

  // Write to name.nnn file with \n if on linux/mac or \r\n if on windows
  fs.writeFileSync(nameFile, name + newline, { encoding: 'utf8' });
  return name;
}

module.exports = { createNameFile };
