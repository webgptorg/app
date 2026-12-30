// Preloaded in each ESLint process; maxRSS is the OS high-water mark, not a heap snapshot.
// Keep this separate from lint.ts so its parent process does not report misleading memory numbers.
process.on('exit', () => {
    const peakRssMiB = Math.round(process.resourceUsage().maxRSS / 1024);
    console.log(`ESLint batch: ${process.uptime().toFixed(1)} s, peak RSS ${String(peakRssMiB)} MiB`);
});
