// Unpacks one file from app.7z in the folder given. Runs on its own, see engine.cjs.
const fs = require('node:fs');
const path = require('node:path');
const { libarchiveWasm } = require('libarchive-wasm');

const WANTED = 'resources/app.asar';
const CHUNK = 1024 * 1024;

/** Reads the archive straight into the unpacker and writes in pieces, so memory use stays low. */
async function unpackFile(archive, target) {
  const unpacker = await libarchiveWasm();
  // The unpacker is loaded. From here on, Electron must not treat app.asar as a folder.
  process.noAsar = true;
  const { module } = unpacker;
  // Growing the memory replaces HEAP8, so look it up again for every use.
  const memory = (at, size) => Buffer.from(module.HEAP8.buffer, at, size);
  const input = fs.openSync(archive, 'r');
  let output;
  try {
    const { size } = fs.fstatSync(input);
    const data = module._malloc(size);
    for (let done = 0; done < size;) {
      const read = fs.readSync(input, memory(data + done, Math.min(CHUNK, size - done)));
      if (!read) throw Error('Truncated archive');
      done += read;
    }
    const reader = unpacker.read_new_memory(data, size, null);
    let entry;
    do {
      entry = unpacker.read_next_entry(reader);
      if (!entry) throw Error('Missing file');
    } while (unpacker.entry_pathname(entry) !== WANTED);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    output = fs.openSync(target, 'wx');
    const piece = module._malloc(CHUNK);
    for (let count; (count = unpacker.read_data(reader, piece, CHUNK)) > 0;)
      fs.writeFileSync(output, memory(piece, count));
  } finally {
    fs.closeSync(input);
    if (output !== undefined) fs.closeSync(output);
  }
}

module.exports = { unpackFile };

if (require.main === module) {
  const folder = process.argv[2];
  unpackFile(path.join(folder, 'app.7z'), path.join(folder, WANTED)).then(
    () => process.exit(0),
    () => process.exit(1),
  );
}
