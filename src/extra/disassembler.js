#!/usr/bin/env node

// disassembler.js
// LCC.js Disassembler - Execution Order Processing with WIP Disassembly

const fs = require('fs');
const { fatalExit } = require('../utils/cliExit');
const { field, signExtend: isaSignExtend, BRANCH_NAMES, EXT_BY_EOP, TRAPS_BY_VECTOR } = require('../core/isa');

// Main Disassembler Class
class Disassembler {
    constructor() {
        // Register names
        this.registerNames = ['r0', 'r1', 'r2', 'r3', 'r4', 'fp', 'sp', 'lr'];

        // Label Counters
        this.codeLabelCounter = 1;
        this.dataLabelCounter = 1;

        // Label Mapping: address -> label (e.g., {0: '@L1', 3: '@D1'})
        this.labels = {};

        // Processed Addresses
        this.processedAddresses = new Set();

        // Disassembled Code Lines
        this.disassembledCode = [];

        // WIP Disassembly Data Structure: address -> {macword, label, opcode, operands, mnemonic, value}
        this.WIPDisassembly = {};

        // Link Register Stack (to handle nested BL/RET)
        this.linkRegisterStack = [];

        // Machine Words Array
        this.machineWords = [];

        // Queue for Addresses to Process
        this.queue = [];

        // Start Address (if provided)
        this.startAddress = null;
    }

    // Main Disassembler Function
    disassemble(fileName) {
        this.readBinaryFile(fileName);
        this.initializeDisassembly();
        this.processInstructions();
        this.adjustZeroDirectives();
        this.outputDisassembledCode();
    }

    // Reads the binary file and populates machine words
    readBinaryFile(fileName) {
        let buffer;
        try {
            buffer = fs.readFileSync(fileName);
        } catch (err) {
            fatalExit(`Cannot open file ${fileName}`, 1);
        }

        let offset = 0;
        const fileSize = buffer.length;

        // Parse Header
        if (buffer[offset++] !== 'o'.charCodeAt(0)) {
            fatalExit('Invalid file signature', 1);
        }

        // Read header entries until 'C' is encountered
        while (offset < fileSize) {
            const entryType = String.fromCharCode(buffer[offset++]);

            if (entryType === 'C') {
                break;
            }

            if (entryType === 'S') {
                // Read next 2 bytes as start address (little endian)
                if (offset + 1 >= fileSize) {
                    fatalExit('Unexpected end of file while reading start address', 1);
                }
                this.startAddress = buffer.readUInt16LE(offset);
                offset += 2;
                continue;
            }

            if (['G', 'E', 'V'].includes(entryType)) {
                // Skip address (2 bytes) and null-terminated string
                offset += 2; // Skip address
                while (offset < fileSize && buffer[offset++] !== 0);
                if (buffer[offset - 1] !== 0) {
                    fatalExit(`Invalid file: ${entryType} entry label has no null terminator`, 1);
                }
                continue;
            }

            if (entryType === 'A') {
                // Skip address (2 bytes)
                offset += 2;
                continue;
            }

            fatalExit(`Unknown header entry type: ${entryType}`, 1);
        }

        // Read Machine Words (16-bit, little endian)
        while (offset + 1 < fileSize) {
            const word = buffer.readUInt16LE(offset);
            this.machineWords.push(word);
            offset += 2;
        }
    }

    // Initializes WIP Disassembly and the processing queue
    initializeDisassembly() {
        // Initialize WIP Disassembly
        for (let i = 0; i < this.machineWords.length; i++) {
            this.WIPDisassembly[i] = {
                macword: this.machineWords[i].toString(16).padStart(4, '0').toUpperCase(),
            };
        }

        // Initialize Processing Queue and Labels
        if (this.startAddress !== null) {
            // Assign @L1 to startAddress
            this.assignLabel(this.startAddress, 'code');
            this.disassembledCode.push(''.padEnd(7) + `.start ${this.labels[this.startAddress]}`);
            this.queue.push(this.startAddress);
        } else {
            // No start address; begin at address 0
            this.queue.push(0);
        }
    }

    // Processes instructions in execution order
    processInstructions() {
        while (this.queue.length > 0) {
            const currentAddress = this.queue.shift();

            // Skip already processed addresses
            if (this.processedAddresses.has(currentAddress)) {
                continue;
            }

            this.processedAddresses.add(currentAddress);

            // Fetch Machine Word
            const word = this.machineWords[currentAddress];
            if (word === undefined) {
                console.warn(`Warning: No machine word found at address ${currentAddress}`);
                continue;
            }

            // Check if the address is a data label
            if (this.labels[currentAddress] && this.labels[currentAddress].startsWith('@D')) {
                // Process data
                this.processData(currentAddress);
                continue; // No need to process further
            }

            // A pc-relative word whose target lies outside the program is almost
            // certainly data reached as code (#1601): print it as `.word`, with a
            // comment saying what it would decode to, and keep going.
            const outside = this.outOfRangeTarget(currentAddress, word);
            if (outside) {
                const entry = this.WIPDisassembly[currentAddress];
                entry.mnemonic = '.word';
                entry.value = this.toSigned16Bit(word);
                entry.comment = `decodes as ${outside.mnemonic} to address ${outside.target}, outside the program`;
                if (this.labels[currentAddress]) entry.label = this.labels[currentAddress];
                this.enqueueNextAddress(currentAddress);
                continue;
            }

            // Disassemble Instruction
            const { mnemonic, operands } = this.disassembleInstruction(currentAddress, word);

            // Update WIP Disassembly
            this.WIPDisassembly[currentAddress].opcode = mnemonic;
            this.WIPDisassembly[currentAddress].operands = operands;

            // Add Label if Exists
            if (this.labels[currentAddress]) {
                this.WIPDisassembly[currentAddress].label = this.labels[currentAddress];
            }

            // Handle Instruction Types
            const opcode = field('opcode', word);

            switch (opcode) {
                case 0x4: // BL or BLR
                    this.handleBL(currentAddress, word);
                    break;
                case 0x2: // LD
                case 0x3: // ST
                case 0xE: // LEA
                    this.handleDataInstruction(currentAddress, word);
                    break;
                case 0xC: // JMP or RET
                    this.handleJMPRET(currentAddress, word);
                    break;
                case 0xF: // TRAP
                    this.handleTrap(currentAddress, word);
                    break;
                default:
                    this.enqueueNextAddress(currentAddress);
            }
        }
    }

    // Adjusts .zero directives to account for labels within the zero range.
    // Labels are sorted ascending; updating zeroCount on each match means each
    // subsequent label is re-checked against the already-reduced range, so multiple
    // labels in one block are all handled without a break.
    adjustZeroDirectives() {
        const addresses = Object.keys(this.WIPDisassembly).map(Number).sort((a, b) => a - b);
        const labelAddresses = Object.keys(this.labels).map(Number).sort((a, b) => a - b);

        for (const addr of addresses) {
            const entry = this.WIPDisassembly[addr];
            if (entry.mnemonic !== '.zero') continue;

            const zeroStart = addr;
            let zeroCount = entry.count;

            // Check for labels within the zero range (excluding the starting address).
            for (const labelAddr of labelAddresses) {
                if (labelAddr <= zeroStart || labelAddr >= zeroStart + zeroCount) continue;
                // Adjust zeroCount to stop before the label.
                const adjustedCount = labelAddr - zeroStart;
                if (adjustedCount <= 0) continue;
                entry.count = adjustedCount;
                zeroCount = adjustedCount;
            }
        }
    }

    // Outputs the final disassembled code
    outputDisassembledCode() {
        const finalDisassembly = [];
        const addresses = Object.keys(this.WIPDisassembly).map(Number).sort((a, b) => a - b);

        for (const addr of addresses) {
            const entry = this.WIPDisassembly[addr];
            const prefix = entry.label ? `${entry.label}:`.padEnd(7) : ''.padEnd(7);
            const line = prefix + this.formatEntryBody(entry);
            if (line.trim() !== '') {
                finalDisassembly.push(line);
            }
        }

        // Prepend the .start line
        if (this.startAddress !== null) {
            finalDisassembly.unshift(this.disassembledCode[0]);
        }
        console.log('\nFinal Disassembled Code:');
        finalDisassembly.forEach(line => console.log(line));
    }

    // Formats the body of a disassembly line (the part after the label column):
    // a directive (.string/.zero/.word), an opcode + optional operands, or the
    // placeholder for a label-only address. Returns '' when there is no body.
    formatEntryBody(entry) {
        if (entry.mnemonic) {
            switch (entry.mnemonic) {
                case '.string': return `.string ${JSON.stringify(entry.value)}`;
                case '.zero':   return `.zero ${entry.count}`;
                case '.word':   return `.word ${entry.value}` + (entry.comment ? ` ; ${entry.comment}` : '');
                default:        return entry.mnemonic;
            }
        }
        if (entry.opcode) {
            return entry.operands ? `${entry.opcode} ${entry.operands}` : `${entry.opcode}`;
        }
        if (entry.label) {
            return '; Empty label';
        }
        return '';
    }

    // For a pc-relative instruction (br*, ld, st, lea, bl) whose target address
    // is not a word of the program, returns { mnemonic, target }; else null.
    // Labels can only be placed on words of the program (#1601).
    outOfRangeTarget(address, word) {
        const opcode = field('opcode', word);
        let mnemonic;
        let offsetField = 'pcoffset9';
        if (opcode === 0x0) mnemonic = this.getBranchMnemonic(field('reg9', word));
        else if (opcode === 0x2) mnemonic = 'ld';
        else if (opcode === 0x3) mnemonic = 'st';
        else if (opcode === 0xE) mnemonic = 'lea';
        else if (opcode === 0x4 && field('bit11', word) === 1) { mnemonic = 'bl'; offsetField = 'pcoffset11'; }
        else return null;
        const target = this.pcTarget(address, word, offsetField);
        return target < this.machineWords.length ? null : { mnemonic, target };
    }

    // Assigns a label to an address based on its type ('code' or 'data')
    assignLabel(address, type) {
        if (this.labels[address]) {
            return this.labels[address];
        }
        const label = type === 'code'
            ? `@L${this.codeLabelCounter++}`
            : `@D${this.dataLabelCounter++}`;
        this.labels[address] = label;
        this.WIPDisassembly[address].label = label;
        return label;
    }

    // Disassembles a single machine word into its mnemonic and operands
    // Instruction fields and names come from src/core/isa.js, shared with the
    // assembler and the interpreter.
    disassembleInstruction(address, word) {
        switch (field('opcode', word)) {
            case 0x0: return this.disassembleBR(address, word);
            case 0x1: return this.disassembleADD(word);
            case 0x2: return this.disassembleLD(address, word);
            case 0x3: return this.disassembleST(address, word);
            case 0x4: return this.disassembleBL(address, word);
            case 0x5: return this.disassembleAND(word);
            case 0x6: return this.disassembleLDR(word);
            case 0x7: return this.disassembleSTR(word);
            case 0x8: return this.disassembleCMP(word);
            case 0x9: return this.disassembleNOT(word);
            case 0xA: return this.disassembleCase10(word);
            case 0xB: return this.disassembleSUB(word);
            case 0xC: return this.disassembleJMPRET(word);
            case 0xD: return this.disassembleMVI(word);
            case 0xE: return this.disassembleLEA(address, word);
            default:  return this.disassembleTRAP(word); // 0xF
        }
    }

    // Register name for a 3-bit register number.
    reg(n) {
        return this.registerNames[n];
    }

    // Target of a pc-relative field: address of the next word plus the offset.
    pcTarget(address, word, offsetField) {
        return (address + 1 + field(offsetField, word)) & 0xFFFF;
    }

    // "baser" or "baser, offset6" (a zero offset is omitted) — blr and jmp.
    baseWithOffset(word) {
        const offset6 = field('offset6', word);
        const baseR = this.reg(field('reg6', word));
        return offset6 !== 0 ? `${baseR}, ${offset6}` : baseR;
    }

    // | bl  | 0100 1 pcoffset11 |
    // | blr | 0100 0 00 baser offset6 |
    disassembleBL(address, word) {
        if (field('bit11', word) === 0) {
            return { mnemonic: 'blr', operands: this.baseWithOffset(word) };
        }
        const targetLabel = this.getOrAssignCodeLabel(this.pcTarget(address, word, 'pcoffset11'));
        return { mnemonic: 'bl', operands: `${targetLabel}` };
    }

    disassembleBR(address, word) {
        const mnemonic = this.getBranchMnemonic(field('reg9', word));
        const operands = `${this.getOrAssignCodeLabel(this.pcTarget(address, word, 'pcoffset9'))}`;
        return { mnemonic, operands };
    }

    // | jmp | 1100  000  baser offset6 | | pc = baser + offset6 |
    // | ret | 1100  000  111   offset6 | | pc = lr + offset6 |
    disassembleJMPRET(word) {
        if (field('reg6', word) === 7 && field('offset6', word) === 0) {
            return { mnemonic: 'ret', operands: '' };
        }
        return { mnemonic: 'jmp', operands: this.baseWithOffset(word) };
    }

    // add / sub / and: dr, sr1, sr2  or  dr, sr1, imm5 (bit 5 set)
    disassembleAluThree(mnemonic, word) {
        const dr = this.reg(field('reg9', word));
        const sr1 = this.reg(field('reg6', word));
        const last = field('bit5', word) !== 0 ? field('imm5', word) : this.reg(field('sr2', word));
        return { mnemonic, operands: `${dr}, ${sr1}, ${last}` };
    }

    disassembleADD(word) { return this.disassembleAluThree('add', word); }
    disassembleSUB(word) { return this.disassembleAluThree('sub', word); }
    disassembleAND(word) { return this.disassembleAluThree('and', word); }

    disassembleCMP(word) {
        const sr1 = this.reg(field('reg6', word));
        const last = field('bit5', word) !== 0 ? field('imm5', word) : this.reg(field('sr2', word));
        return { mnemonic: 'cmp', operands: `${sr1}, ${last}` };
    }

    disassembleMVI(word) {
        return { mnemonic: 'mvi', operands: `${this.reg(field('reg9', word))}, ${field('pcoffset9', word)}` };
    }

    // | ldr | 0110  dr   baser offset6 | | dr = mem[baser + offset6] |
    // | str | 0111  sr   baser offset6 | | mem[baser + offset6] = sr |
    disassembleMemOffset6(mnemonic, word) {
        const r = this.reg(field('reg9', word));
        const baseR = this.reg(field('reg6', word));
        return { mnemonic, operands: `${r}, ${baseR}, ${field('offset6', word)}` };
    }

    disassembleLDR(word) { return this.disassembleMemOffset6('ldr', word); }
    disassembleSTR(word) { return this.disassembleMemOffset6('str', word); }

    // Extended group (opcode 10); the eopcode in bits 4-0 picks the instruction.
    // push/pop print one register; mul/div/rem/or/xor/mvr/sext print two;
    // srl/sra/sll/rol/ror print the register and the count (bits 8-5), always,
    // so the line reassembles to the same word (#1599).
    disassembleCase10(word) {
        const row = EXT_BY_EOP[field('eopcode', word)];
        if (!row) return { mnemonic: '???', operands: '' };
        const first = this.reg(field('reg9', word));
        if (row.form === 'shift') return { mnemonic: row.mnemonic, operands: `${first}, ${field('ct', word)}` };
        const twoRegisters = row.form === 'regPair' || row.form === 'move';
        const operands = twoRegisters ? `${first}, ${this.reg(field('reg6', word))}` : `${first}`;
        return { mnemonic: row.mnemonic, operands };
    }

    disassembleNOT(word) {
        return { mnemonic: 'not', operands: `${this.reg(field('reg9', word))}, ${this.reg(field('reg6', word))}` };
    }

    // ld / st / lea: register + data label (pc-relative 9-bit offset)
    disassemblePcRel9(mnemonic, address, word) {
        const dataLabel = this.getOrAssignDataLabel(this.pcTarget(address, word, 'pcoffset9'));
        return { mnemonic, operands: `${this.reg(field('reg9', word))}, ${dataLabel}` };
    }

    disassembleLD(address, word) { return this.disassemblePcRel9('ld', address, word); }
    disassembleST(address, word) { return this.disassemblePcRel9('st', address, word); }
    disassembleLEA(address, word) { return this.disassemblePcRel9('lea', address, word); }

    disassembleTRAP(word) {
        const trapvect8 = field('trapvec', word);
        const trapInfo = this.getTrapInfo(trapvect8);
        if (!trapInfo) {
            return { mnemonic: 'trap', operands: `${trapvect8}` };
        }
        return { mnemonic: trapInfo.mnemonic, operands: trapInfo.needsRegister ? `${this.reg(field('reg9', word))}` : '' };
    }

    // Handles BL (Branch and Link) Instructions
    handleBL(currentAddress, word) {
        const targetAddress = this.pcTarget(currentAddress, word, 'pcoffset11');
        // Save link register (address of next instruction)
        const linkAddress = currentAddress + 1;
        this.linkRegisterStack.push(linkAddress);
        // Enqueue target address
        this.queue.unshift(targetAddress);
        // Enqueue next instruction after BL instruction at end of queue
        this.enqueueNextAddress(currentAddress);
    }

    // Handles Data Instructions (LD, ST, LEA)
    handleDataInstruction(currentAddress, word) {
        const nextAddress = currentAddress + 1;
        const opcode = field('opcode', word);
        if (![0x2, 0x3, 0xE].includes(opcode)) return; // ld, st, lea
        const dataAddress = this.pcTarget(currentAddress, word, 'pcoffset9');
        // Always enqueue dataAddress for processing
        this.queue.unshift(dataAddress);
        // Enqueue next instruction address
        this.queue.push(nextAddress);
    }

    // Handles JMP and RET Instructions
    handleJMPRET(currentAddress, word) {
        const baseR = field('reg6', word);
        const offset6 = field('offset6', word);
        if (baseR !== 7 || offset6 !== 0) { // JMP
            this.enqueueNextAddress(currentAddress);
            return;
        }
        // RET
        if (this.linkRegisterStack.length === 0) {
            console.warn(`Warning: RET encountered at ${currentAddress} with empty link register stack`);
            return;
        }
        const returnAddress = this.linkRegisterStack.pop();
        this.queue.unshift(returnAddress);
    }

    // Handles TRAP Instructions
    handleTrap(currentAddress, word) {
        const trapvect8 = field('trapvec', word);
        if (trapvect8 === 0x00) { // halt
            this.WIPDisassembly[currentAddress].opcode = 'halt';
        }
        this.enqueueNextAddress(currentAddress);
    }

    // Enqueues the next sequential address for processing
    enqueueNextAddress(currentAddress) {
        const nextAddress = currentAddress + 1;
        if (nextAddress < this.machineWords.length && !this.processedAddresses.has(nextAddress)) {
            this.queue.push(nextAddress);
        }
    }

    // Assigns or retrieves a code label for a given address
    getOrAssignCodeLabel(address) {
        if (this.labels[address]) {
            return this.labels[address];
        }
        return this.assignLabel(address, 'code');
    }

    // Assigns or retrieves a data label for a given address
    getOrAssignDataLabel(address) {
        if (this.labels[address]) {
            return this.labels[address];
        }
        return this.assignLabel(address, 'data');
    }

    // Processes Data Sections (e.g., Strings)
    processData(address) {
        const MAX_STRING_LENGTH = 32768; // defensive cap: upper bound is the 16-bit address space
        const dataEntries = []; // Array to hold data entries
        let str = ''; // String accumulator
        let zeroCount = 0; // Counter for zeros
        let strStartAddress = null; // Starting address of a string
        let zeroStartAddress = null; // Starting address of zeros
        let justFinishedString = false; // Flag to skip null terminator

        // Flush helpers close over the accumulators above so the several sites that
        // need to "emit a pending string / zero run" don't each repeat push+reset.
        const flushString = () => {
            if (str.length === 0) return;
            dataEntries.push({ type: '.string', value: str, address: strStartAddress });
            str = '';
            strStartAddress = null;
        };
        const flushZeros = () => {
            if (zeroCount === 0) return;
            dataEntries.push({ type: '.zero', count: zeroCount, address: zeroStartAddress });
            zeroCount = 0;
            zeroStartAddress = null;
        };

        // A `for` loop (not `while`) so guard-clause `continue`s still advance the
        // address, while `break` exits without advancing — matching the original.
        for (let currentAddress = address; currentAddress < this.machineWords.length; currentAddress++) {
            // A new label (other than the starting one) ends this data run.
            if (this.labels[currentAddress] && currentAddress !== address) {
                flushZeros();
                break;
            }

            const word = this.machineWords[currentAddress];
            const lowByte = word & 0xFF;

            if (lowByte === 0) {
                if (str.length > 0) {
                    // A zero terminates the current string.
                    flushString();
                    justFinishedString = true;
                    break;
                }
                if (justFinishedString) {
                    // Skip the lone null terminator that followed a string.
                    justFinishedString = false;
                    continue;
                }
                // Otherwise accumulate a run of zeros.
                if (zeroCount === 0) zeroStartAddress = currentAddress;
                zeroCount++;
                continue;
            }

            // Non-zero byte: any pending zero run ends here.
            flushZeros();

            if (this.isPrintableASCII(lowByte)) {
                if (strStartAddress === null) strStartAddress = currentAddress;
                str += String.fromCharCode(lowByte);
                // Flush when the string exceeds the cap to bound memory usage.
                if (str.length >= MAX_STRING_LENGTH) flushString();
                continue;
            }

            // Non-printable byte: flush any pending string, emit a signed .word.
            flushString();
            dataEntries.push({ type: '.word', value: this.toSigned16Bit(word), address: currentAddress });
        }

        // After the loop, save any pending data entries (string before zeros, as before).
        flushString();
        flushZeros();

        // Update WIPDisassembly with the data entries.
        this.updateDisassemblyWithData(dataEntries);
    }

    // Updates WIPDisassembly with data entries
    updateDisassemblyWithData(dataEntries) {
        for (const entry of dataEntries) {
            if (entry.type === '.string') {
                this.WIPDisassembly[entry.address].mnemonic = '.string';
                this.WIPDisassembly[entry.address].value = entry.value;
            } else if (entry.type === '.zero') {
                this.WIPDisassembly[entry.address].mnemonic = '.zero';
                this.WIPDisassembly[entry.address].count = entry.count;
            } else if (entry.type === '.word') {
                this.WIPDisassembly[entry.address].mnemonic = '.word';
                this.WIPDisassembly[entry.address].value = entry.value;
            }

            let entryLength = 1;
            if (entry.type === '.zero') {
                entryLength = entry.count;
            } else if (entry.type === '.string') {
                entryLength = entry.value.length + 1;
            }
            for (let i = 0; i < entryLength; i++) {
                this.processedAddresses.add(entry.address + i);
            }
        }
    }

    // Utility Functions

    // Sign-extends a value based on the bit count
    signExtend(value, bitCount) {
        return isaSignExtend(value, bitCount);
    }

    // Converts a 16-bit unsigned value to a signed integer
    toSigned16Bit(value) {
        return (value & 0x8000) ? value - 0x10000 : value;
    }

    // Canonical branch mnemonic for a condition code (src/core/isa.js).
    getBranchMnemonic(cc) {
        return BRANCH_NAMES[cc] || 'br';
    }

    // Core trap by vector (src/core/isa.js); undefined for an unknown vector.
    getTrapInfo(trapvect8) {
        const row = TRAPS_BY_VECTOR[trapvect8];
        return row ? { mnemonic: row.mnemonic, needsRegister: !!row.register } : undefined;
    }

    // Determines if a byte represents a printable ASCII character
    isPrintableASCII(byte) {
        return ((byte >= 32 && byte <= 126) || byte === 10); // Printable ASCII range
    }
}

// Main Execution Entry Point
if (require.main === module) {
    if (process.argv.length !== 3) {
        fatalExit('Usage: node disassembler.js <filename>', 1);
    }

    const fileName = process.argv[2];
    const disassembler = new Disassembler();
    disassembler.disassemble(fileName);
}

// Export seam: the class is otherwise reachable only via the CLI above.
// The per-instruction disassemble*/signExtend methods are pure (word -> text),
// which makes them unit-testable without file I/O — see tests/new/disassembler.unit.spec.js.
module.exports = Disassembler;
