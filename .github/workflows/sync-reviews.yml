import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const PLACE_ID = "ChIJEbnnx6p3Z0gRoxcr4cvgTWo";
const MAPS_URL =
  "https://www.google.com/maps/place//data=!4m2!3m1!1s0x486777aac7e7b911:0x6a4de0cbe12b17a3?hl=en&ucbcb=1";
const OUTPUT_FILE = path.resolve("reviews.json");

function saveJson({ rating, totalReviewCount, reviews, googleMapsUrl }) {
  const payload = {
    businessName: "Pearl Cars",
    address: "Windmill View, Windmillhill, Dublin 24, D24 NWY9, Ireland",
    placeId: PLACE_ID,
    googleMapsUrl: googleMapsUrl || MAPS_URL,
    rating: Number(rating) || 5.0,
    totalReviewCount: Math.max(Number(totalReviewCount) || 0, reviews.length),
    lastSyncedAt: new Date().toISOString(),
    reviews
  };
  fs.writeFileSync(OUTPUT_FILE, JSON.stringify(payload, null, 2) + "\n", "utf-8");
  console.log(`Saved ${reviews.length} live reviews to reviews.json.`);
}

async function fetchViaPlaywright() {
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
      {
        name: "CONSENT",
        value: "YES+cb.20240101-00-p0.en+FX+999",
        domain: ".google.com",
        path: "/"
      },
      {
        name: "SOCS",
        value: "CAISHAgBEhJnd3NfMjAyNDAxMDEtMF9SQzIaAmVuIAEaBgiA_LyaBg",
        domain: ".google.com",
        path: "/"
      }
    ]);

    const page = await context.newPage();
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "webdriver", { get: () => undefined });
    });

    console.log("Opening Pearl Cars on Google Maps...");
    await page.goto(MAPS_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForTimeout(4500);

    // Dismiss any consent overlay if present
    const consentBtn = page
      .locator('button[aria-label="Accept all"], button:has-text("Accept all"), button:has-text("Reject all")')
      .first();
    if (await consentBtn.isVisible().catch(() => false)) {
      await consentBtn.click().catch(() => {});
      await page.waitForTimeout(3500);
    }

    // Grab summary rating and total review count
    const summary = await page.evaluate(() => {
      const ratingEl = document.querySelector('div.F7nice span[aria-hidden="true"]');
      const countEl = document.querySelector('div.F7nice span[aria-label*="review"]');
      const rating = ratingEl ? parseFloat(ratingEl.textContent.trim()) : 5.0;
      const countMatch = (countEl?.getAttribute("aria-label") || "").match(/[\d,]+/);
      const totalReviewCount = countMatch ? parseInt(countMatch[0].replace(/,/g, ""), 10) : 0;
      return { rating, totalReviewCount };
    });
    console.log("Detected summary:", summary);

    // Open Reviews tab
    const tabSelectors = [
      'button[role="tab"]:has-text("Reviews")',
      'button[aria-label*="Reviews"]',
      'button.HHrUdb'
    ];
    for (const sel of tabSelectors) {
      const el = page.locator(sel).first();
      if (await el.isVisible().catch(() => false)) {
        await el.click().catch(() => {});
        console.log("Opened Reviews tab via:", sel);
        await page.waitForTimeout(3500);
        break;
      }
    }

    // Sort by Newest
    const sortBtn = page.locator('button[aria-label*="Sort"], button:has-text("Sort")').first();
    if (await sortBtn.isVisible().catch(() => false)) {
      await sortBtn.click().catch(() => {});
      await page.waitForTimeout(1000);
      const newest = page.locator('[role="menuitemradio"]:has-text("Newest")').first();
      if (await newest.isVisible().catch(() => false)) {
        await newest.click().catch(() => {});
        await page.waitForTimeout(3000);
      }
    }

    // Hover inside the left Reviews sidebar so mouse-wheel events scroll the reviews feed
    const firstCard = page.locator("div.jftiEf").first();
    const box = await firstCard.boundingBox().catch(() => null);
    const hoverX = box ? box.x + box.width / 2 : 240;
    const hoverY = box ? Math.min(box.y + 80, 600) : 500;
    await page.mouse.move(hoverX, hoverY);

    // Scroll aggressively until ALL reviews are loaded
    let prevCount = 0;
    let stableRounds = 0;
    const targetCount = summary.totalReviewCount || 100;

    for (let i = 0; i < 40; i++) {
      // 1) Real mouse wheel scroll inside the sidebar
      await page.mouse.wheel(0, 3000);
      await page.waitForTimeout(500);

      // 2) Scroll every scrollable m6QErb container + bring the last review card into view
      const currentCount = await page.evaluate(() => {
        document.querySelectorAll("div.m6QErb").forEach((el) => {
          if (el.scrollHeight > el.clientHeight + 20) {
            el.scrollTop = el.scrollHeight;
          }
        });
        const cards = document.querySelectorAll("div.jftiEf");
        if (cards.length) {
          cards[cards.length - 1].scrollIntoView({ behavior: "instant", block: "end" });
        }
        return cards.length;
      });

      console.log(`Scroll round ${i + 1}: ${currentCount} reviews loaded`);

      if (currentCount >= targetCount && targetCount > 0) {
        break;
      }

      if (currentCount > prevCount) {
        prevCount = currentCount;
        stableRounds = 0;
      } else {
        stableRounds += 1;
        if (stableRounds >= 5 && currentCount > 0) break;
      }
      await page.waitForTimeout(1500);
    }

    // Click EVERY "More" button so all reviews have complete, untruncated text
    const moreButtons = page.locator('div.jftiEf button.w8nwRe, div.jftiEf button.kyuRq');
    const moreCount = await moreButtons.count().catch(() => 0);
    console.log(`Expanding ${moreCount} truncated reviews...`);
    for (let i = 0; i < moreCount; i++) {
      await moreButtons.nth(i).click().catch(() => {});
    }
    await page.waitForTimeout(1500);

    // Extract ALL complete reviews
    const reviews = await page.evaluate((mapsUrl) => {
      const cards = Array.from(document.querySelectorAll("div.jftiEf"));
      const seen = new Set();
      const out = [];
      cards.forEach((card, idx) => {
        const authorName = card.querySelector(".d4r55")?.textContent?.trim() || "";
        if (!authorName) return;
        const authorPhoto = card.querySelector("img.NBa7we")?.getAttribute("src") || "";
        const starLabel = card.querySelector('span.kvMYJc[role="img"]')?.getAttribute("aria-label") || "";
        const starMatch = starLabel.match(/(\d)/);
        const rating = starMatch ? parseInt(starMatch[1], 10) : 5;
        const relativeTime = card.querySelector(".rsqaWe")?.textContent?.trim() || "Recently";
        const text = card.querySelector(".wiI7pd")?.textContent?.trim() || "";
        const key = authorName.toLowerCase() + "::" + text.toLowerCase().slice(0, 80);
        if (seen.has(key)) return;
        seen.add(key);
        out.push({
          id: card.getAttribute("data-review-id") || `gmaps-${idx}`,
          authorName,
          authorPhoto,
          rating,
          relativeTime,
          text: text || `Rated ${rating} stars on Google.`,
          authorUri: mapsUrl
        });
      });
      return out;
    }, MAPS_URL);

    console.log(`Extracted ${reviews.length} complete live reviews.`);
    if (!reviews.length) {
      throw new Error("0 reviews extracted from Google Maps.");
    }

    saveJson({
      rating: summary.rating,
      totalReviewCount: summary.totalReviewCount,
      googleMapsUrl: MAPS_URL,
      reviews
    });
  } finally {
    await browser.close();
  }
}

fetchViaPlaywright().catch((err) => {
  console.error("SYNC FAILED:", err.message);
  process.exit(1);
});
