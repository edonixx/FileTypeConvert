// Ebook conversions with Calibre's ebook-convert.
async function convert(ctx) {
  await ctx.run(ctx.tools.calibre, [ctx.input, ctx.output], {
    timeout: 15 * 60 * 1000,
    onStdout(s) {
      const m = [...s.matchAll(/^\s*(\d+)%/gm)].pop();
      if (m) ctx.progress(Math.min(0.99, Number(m[1]) / 100));
    },
  });
}

module.exports = { convert };
