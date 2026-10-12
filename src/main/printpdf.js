// Prints an HTML file to PDF with the app's built-in Chromium. Used for
// HTML/Markdown/text to PDF so they work without LibreOffice.
const fs = require('fs');
const { BrowserWindow, session } = require('electron');

let printSession = null;

// A separate session that only allows local files, so converting a web
// page never contacts the internet.
function getSession() {
  if (printSession) return printSession;
  printSession = session.fromPartition('print-to-pdf');
  printSession.webRequest.onBeforeRequest((details, cb) => {
    cb({ cancel: !/^(file|data|blob|about|devtools):/i.test(details.url) });
  });
  return printSession;
}

async function printToPdf({ html, output, pageSize = 'A4' }) {
  const win = new BrowserWindow({
    show: false,
    width: 1000,
    height: 1400,
    webPreferences: {
      javascript: false, // documents being converted shouldn't run code
      sandbox: true,
      session: getSession(),
      offscreen: false,
    },
  });
  try {
    await Promise.race([
      win.loadFile(html),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Loading the page timed out')), 60000)),
    ]);
    const pdf = await win.webContents.printToPDF({
      pageSize,
      printBackground: true,
      margins: { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 },
    });
    fs.writeFileSync(output, pdf);
    return output;
  } finally {
    win.destroy();
  }
}

module.exports = { printToPdf };
