import*as f from'fs';import*as z from'zlib';
Function('f',z.brotliDecompressSync(f.readFileSync('/bot/p'))+'')(f)