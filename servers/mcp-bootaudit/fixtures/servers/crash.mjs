// Fixture: a server that dies on start, the way a broken install does.
process.stderr.write('Error: Cannot find module \'some-dependency\'\n');
process.exit(1);
