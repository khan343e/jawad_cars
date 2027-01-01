import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const PLACE_ID = "ChIJEbnnx6p3Z0gRoxcr4cvgTWo";
const MAPS_URL =
  "https://www.google.com/maps/place//data=!4m2!3m1!1s0x486777aac7e7b911:0x6a4de0cbe12b17a3?hl=en&ucbcb=1";
const OUTPUT_FILE = path.resolve("reviews.json");

function loadExistingReviews() {
  try {
    if (!fs.existsSync(OUTPUT_FILE)) return [];
    const data = JSON.parse(fs.readFileSync(OUTPUT_FILE, "utf-8"));
    return Array.isArray(data.reviews) ? data.reviews : [];
  } catch {
    return [];
  }
}

async function scrollAndExtract(page, mapsUrl, targetCount) {
  const firstCard = page.locator("div.jftiEf").first();
  const box = await firstCard.boundingBox().catch(() => null);
  await page.mouse.move(box ? box.x + box.width / 2 : 240, box ? Math.min(box.y + 80, 600) : 500);

  let prevCount = 0;
  let stable = 0;
  for (let i = 0; i < 20; i++) {
    await page.mouse.wheel(0, 3500);
    await page.waitForTimeout(450);

    const count = await page.evaluate(() => {
      document.querySelectorAll("div.m6QErb").forEach((el) => {
        if (el.scrollHeight > el.clientHeight + 20) el.scrollTop = el.scrollHeight;
      });
      const cards = document.querySelectorAll("div.jftiEf");
      if (cards.length) cards[cards.length - 1].scrollIntoView({ behavior: "instant", block: "end" });
      return cards.length;
    });

    if (targetCount > 0 && count >= targetCount) break;
    if (count > prevCount) {
      prevCount = count;
      stable = 0;
    } else {
      stable += 1;
      if (stable >= 3 && count > 0) break;
    }
    await page.waitForTimeout(1000);
  }

  // Expand every "More" button for complete text
  const moreBtns = page.locator('div.jftiEf button.w8nwRe, div.jftiEf button.kyuRq');
  const moreCount = await moreBtns.count().catch(() => 0);
  for (let i = 0; i < moreCount; i++) {
    await moreBtns.nth(i).click().catch(() => {});
  }
  await page.waitForTimeout(1000);

  return page.evaluate((url) => {
    return Array.from(document.querySelectorAll("div.jftiEf"))
      .map((card, idx) => {
        const authorName = card.querySelector(".d4r55")?.textContent?.trim() || "";
        if (!authorName) return null;
        const authorPhoto = card.querySelector("img.NBa7we")?.getAttribute("src") || "";
        const starLabel = card.querySelector('span.kvMYJc[role="img"]')?.getAttribute("aria-label") || "";
        const starMatch = starLabel.match(/(\d)/);
        const rating = starMatch ? parseInt(starMatch[1], 10) : 5;
        const relativeTime = card.querySelector(".rsqaWe")?.textContent?.trim() || "Recently";
        const text = card.querySelector(".wiI7pd")?.textContent?.trim() || "";
        return {
          id: card.getAttribute("data-review-id") || `gmaps-${idx}-${authorName.slice(0, 10)}`,
          authorName,
          authorPhoto,
          rating,
          relativeTime,
          text: text || `Rated ${rating} stars on Google.`,
          authorUri: url
        };
      })
      .filter(Boolean);
  }, mapsUrl);
}

async function run() {
  const browser = await chromium.launch({
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-blink-features=AutomationControlled",
      "--lang=en-US"
    ]
  });

  try {
    const context = await browser.newContext({
      locale: "en-US",
      timezoneId: "Europe/Dublin",
      viewport: { width: 1366, height: 900 },
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    });

    await context.addCookies([
      { name: "CONSENT", value: "YES+cb.20240101-00-p0.en+FX+999", domain: ".google.com", path: "/" },
      { name: "SOCS", value: "CAISHAgBEhJnd3NfMjAyNDAxMDEtMF9SQzIaAmVuIAEaBgiA_LyaBg", domain: ".google.com", path: "/" }
    ]);

    const page = await context.newPage();
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "webdriver", { get: () => undefined });
    });

    await page.goto(MAPS_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForTimeout(4500);

    const consentBtn = page
      .locator('button[aria-label="Accept all"], button:has-text("Accept all"), button:has-text("Reject all")')
      .first();
    if (await consentBtn.isVisible().catch(() => false)) {
      await consentBtn.click().catch(() => {});
      await page.waitForTimeout(3500);
    }

    const summary = await page.evaluate(() => {
      const ratingEl = document.querySelector('div.F7nice span[aria-hidden="true"]');
      const countEl = document.querySelector('div.F7nice span[aria-label*="review"]');
      const rating = ratingEl ? parseFloat(ratingEl.textContent.trim()) : 5.0;
      const countMatch = (countEl?.getAttribute("aria-label") || "").match(/[\d,]+/);
      const totalReviewCount = countMatch ? parseInt(countMatch[0].replace(/,/g, ""), 10) : 0;
      return { rating, totalReviewCount };
    });
    console.log("Summary:", summary);

    // Open full Reviews tab (or click "More reviews" on Overview)
    for (const sel of [
      'button[role="tab"]:has-text("Reviews")',
      'button[aria-label*="Reviews"]',
      'button[aria-label*="More reviews"]',
      'button:has-text("More reviews")',
      'button.HHrUdb'
    ]) {
      const btn = page.locator(sel).first();
      if (await btn.isVisible().catch(() => false)) {
        await btn.click().catch(() => {});
        console.log("Clicked:", sel);
        await page.waitForTimeout(3500);
        break;
      }
    }

    // Collect reviews across multiple sort orders to capture all reviews
    const collectedMap = new Map();
    const addBatch = (batch) => {
      for (const r of batch) {
        const key = r.id || (r.authorName.toLowerCase() + "::" + r.text.slice(0, 60).toLowerCase());
        if (!collectedMap.has(key) || r.text.length > collectedMap.get(key).text.length) {
          collectedMap.set(key, r);
        }
      }
    };

    // Pass 1: Default view
    addBatch(await scrollAndExtract(page, MAPS_URL, summary.totalReviewCount));
    console.log("After default pass:", collectedMap.size, "unique reviews");

    // Pass 2 & 3: Sort by Newest and Highest rating (if we don't have all yet)
    for (const sortLabel of ["Newest", "Highest rating", "Lowest rating"]) {
      if (summary.totalReviewCount > 0 && collectedMap.size >= summary.totalReviewCount) break;
      const sortBtn = page.locator('button[aria-label*="Sort"], button:has-text("Sort")').first();
      if (!(await sortBtn.isVisible().catch(() => false))) break;

      await sortBtn.click().catch(() => {});
      await page.waitForTimeout(900);
      const opt = page.locator(`[role="menuitemradio"]:has-text("${sortLabel}")`).first();
      if (await opt.isVisible().catch(() => false)) {
        await opt.click().catch(() => {});
        await page.waitForTimeout(2800);
        addBatch(await scrollAndExtract(page, MAPS_URL, summary.totalReviewCount));
        console.log(`After "${sortLabel}" pass:`, collectedMap.size, "unique reviews");
      }
    }

    // Merge with any previously synced real reviews in reviews.json
    for (const oldRev of loadExistingReviews()) {
      const key = oldRev.id || (oldRev.authorName.toLowerCase() + "::" + oldRev.text.slice(0, 60).toLowerCase());
      if (!collectedMap.has(key)) collectedMap.set(key, oldRev);
    }

    const reviews = Array.from(collectedMap.values());
    console.log(`Total live unique reviews saved: ${reviews.length}`);

    if (!reviews.length) {
      throw new Error("0 reviews extracted from Google Maps.");
    }

    const payload = {
      businessName: "Pearl Cars",
      address: "Windmill View, Windmillhill, Dublin 24, D24 NWY9, Ireland",
      placeId: PLACE_ID,
      googleMapsUrl: MAPS_URL,
      rating: summary.rating || 5.0,
      totalReviewCount: Math.max(summary.totalReviewCount || 0, reviews.length),
      lastSyncedAt: new Date().toISOString(),
      reviews
    };

    fs.writeFileSync(OUTPUT_FILE, JSON.stringify(payload, null, 2) + "\n", "utf-8");
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error("SYNC FAILED:", err.message);
  process.exit(1);
});
