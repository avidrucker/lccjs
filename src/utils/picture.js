#!/usr/bin/env node

// picture.js
// Reads a .o or .e file and outputs a "picture" of the file

const fs = require('fs');
const { InvalidExecutableFormatError } = require('./errors');

/**
 * Reads a NUL-terminated string from `offset`. Pure. Doesn't fail when there's
 * no NUL: it reads to the end of the buffer.
 * @param {ArrayLike<number>} buffer
 * @param {number} offset
 * @returns {{str: string, offset: number}} The text, and the offset just past the
 *   NUL (or `buffer.length` when there was none).
 */
function readNullTerminatedString(buffer, offset) {
    let str = '';
    while (offset < buffer.length) {
        const byte = buffer[offset++];
        if (byte === 0) break;
        str += String.fromCharCode(byte);
    }
    return { str, offset };
}

/**
 * One entry in a picture's header. `type` is `o` or `C` (bare markers, no other
 * fields), `S`/`A` (with `address`), or `G`/`E`/`e`/`V` (with `address` and `label`).
 * @typedef {object} PictureHeaderEntry
 * @property {string} type
 * @property {number} [address]
 * @property {string} [label]
 */

/**
 * Parses an `.o` or `.e` file's bytes into a "picture" for display. Pure.
 *
 * More lenient than the linker's `parseObjectModuleBuffer`: a label with no NUL
 * terminator runs to the end of the buffer, and a missing `C` marker isn't an
 * error (the header just ends). A trailing odd byte is ignored.
 *
 * @param {Buffer} buffer
 * @returns {{header: PictureHeaderEntry[], codeWords: number[]}}
 * @throws {InvalidExecutableFormatError} When the buffer is empty, doesn't start
 *   with `o`, ends inside an entry's address, or has an unknown entry type.
 */
function parseObjectPicture(buffer) {
    let offset = 0;
    const fileSize = buffer.length;
    const header = [];

    if (offset >= fileSize) {
        throw new InvalidExecutableFormatError('Unexpected end of file');
    }

    const initialChar = String.fromCharCode(buffer[offset++]);
    if (initialChar !== 'o') {
        throw new InvalidExecutableFormatError("File does not start with 'o'");
    }
    header.push({ type: 'o' });

    // Read header entries until the 'C' terminator (or end of buffer).
    while (offset < fileSize) {
        const entryType = String.fromCharCode(buffer[offset++]);
        if (entryType === 'C') {
            header.push({ type: 'C' });
            break;
        }
        switch (entryType) {
            case 'S':
            case 'A': {
                if (offset + 1 >= fileSize) {
                    throw new InvalidExecutableFormatError(`Unexpected end of file while reading ${entryType} entry`);
                }
                const address = buffer.readUInt16LE(offset);
                offset += 2;
                header.push({ type: entryType, address });
                break;
            }
            case 'G':
            case 'E':
            case 'e':
            case 'V': {
                if (offset + 1 >= fileSize) {
                    throw new InvalidExecutableFormatError(`Unexpected end of file while reading ${entryType} entry`);
                }
                const address = buffer.readUInt16LE(offset);
                offset += 2;
                const { str: label, offset: newOffset } = readNullTerminatedString(buffer, offset);
                offset = newOffset;
                header.push({ type: entryType, address, label });
                break;
            }
            default:
                throw new InvalidExecutableFormatError(`Unknown header entry type: ${entryType}`);
        }
    }

    // Remaining whole 16-bit words form the code section.
    const codeWords = [];
    while (offset + 1 < fileSize) {
        const word = buffer.readUInt16LE(offset);
        offset += 2;
        codeWords.push(word);
    }

    return { header, codeWords };
}

/**
 * Formats a parsed picture as display text: `Header:` with one entry per line
 * (addresses as 4 hex digits), then `Code:` with 8 words per line. Pure.
 * @param {{header: PictureHeaderEntry[], codeWords: number[]}} picture
 * @returns {string} Lines joined with `\n`, no trailing newline.
 */
function formatPicture({ header, codeWords }) {
    const lines = ['Header:'];
    for (const entry of header) {
        if (entry.type === 'o' || entry.type === 'C') {
            lines.push(`   ${entry.type}`);
        } else if (entry.label !== undefined) {
            lines.push(`   ${entry.type} ${entry.address.toString(16).padStart(4, '0')} ${entry.label}`);
        } else {
            lines.push(`   ${entry.type} ${entry.address.toString(16).padStart(4, '0')}`);
        }
    }

    lines.push('Code:');
    let codeLine = '   ';
    for (let i = 0; i < codeWords.length; i++) {
        codeLine += codeWords[i].toString(16).padStart(4, '0');
        if ((i + 1) % 8 === 0) {
            lines.push(codeLine);
            codeLine = '   ';
        } else {
            codeLine += ' ';
        }
    }
    if (codeLine.trim() !== '') {
        lines.push(codeLine);
    }
    return lines.join('\n');
}

// CLI wrapper: owns argv parsing, file I/O, console output, and exit codes.
if (require.main === module) {
    if (process.argv.length !== 3) {
        console.error('Usage: node picture.js <filename>');
        process.exit(1);
    }

    const fileName = process.argv[2];
    let buffer;
    try {
        buffer = fs.readFileSync(fileName);
    } catch (err) {
        console.error(`Cannot open file ${fileName}`);
        process.exit(1);
    }

    try {
        console.log(formatPicture(parseObjectPicture(buffer)));
    } catch (err) {
        console.error(err.message);
        process.exit(1);
    }
}

// Export seam: readNullTerminatedString/parseObjectPicture/formatPicture are pure
// functions — unit-testable without file I/O. See tests/new/picture.unit.spec.js.
module.exports = { readNullTerminatedString, parseObjectPicture, formatPicture };
