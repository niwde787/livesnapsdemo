const puppeteer = require('puppeteer');

(async () => {
  const browser = await puppeteer.launch({ args: ['--no-sandbox'] });
  const page = await browser.newPage();
  
  page.on('console', msg => console.log('PAGE LOG:', msg.text()));
  page.on('pageerror', error => console.log('PAGE ERROR:', error.message));
  
  await page.goto('https://ais-dev-3gzall6ea35xr3oauvz4lg-69424870763.us-east5.run.app', { waitUntil: 'networkidle2' });
  await new Promise(r => setTimeout(r, 2000));
  
  const rootHtml = await page.evaluate(() => {
    return document.getElementById('root').innerHTML.substring(0, 500);
  });
  console.log('ROOT HTML:', rootHtml);
  
  await browser.close();
  process.exit(0);
})();
