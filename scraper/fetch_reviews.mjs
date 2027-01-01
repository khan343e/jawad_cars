import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const MAPS_URL =
  "https://www.google.com/maps/place//data=!4m2!3m1!1s0x486777aac7e7b911:0x6a4de0cbe12b17a3?hl=en";
const OUTPUT_FILE = path.resolve("reviews.json");

function loadExisting() {
  if (!fs.existsSync(OUTPUT_FILE)) {
    return {
      businessName: "Pearl Cars",
      address: "Windmill View, Windmillhill, Dublin 24, D24 NWY9, Ireland",
      placeId: "ChIJEbnnx6p3Z0gRoxcr4cvgTWo",
      googleMapsUrl: MAPS_URL,
      rating: 5.0,
      totalReviewCount: 13,
      lastSyncedAt: new Date().toISOString(),
      reviews: []
    };
  }
  return JSON.parse(fs.readFileSync(OUTPUT_FILE, "utf-8"));
}

function makeKey(authorName, text) {
  return (
    String(authorName || "").trim().toLowerCase() +
    "::" +
    String(text || "").trim().toLowerCase().slice(0, 60)
  );
}

async function run() {
  const existing = loadExisting();
  const browser = await chromium.launch({ headless: true });

  try {
    const context = await browser.newContext({
      locale: "en-IE",
      viewport: { width: 1280, height: 900 },
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    });
    const page = await context.newPage();

    console.log("Opening Pearl Cars Google Maps listing...");
    await page.goto(MAPS_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForTimeout(3000);

    // Handle Google EU cookie consent screen if present
    const consentBtn = page.locator(
      'button:has-text("Accept all"), button:has-text("Reject all"), form button[aria-label*="Accept"]'
    ).first();
    if (await consentBtn.isVisible().catch(() => false)) {
      await consentBtn.click().catch(() => {});
      await page.waitForTimeout(2500);
    }

    // Extract overall rating and review count if visible
    const summary = await page.evaluate(() => {
      const ratingEl = document.querySelector('div.F7nice span[aria-hidden="true"]');
      const countEl = document.querySelector('div.F7nice span[aria-label*="review"]');
      const rating = ratingEl ? parseFloat(ratingEl.textContent.trim()) : null;
      const countMatch = countEl ? countEl.getAttribute("aria-label")?.match(/[\d,]+/) : null;
      const count = countMatch ? parseInt(countMatch[0].replace(/,/g, ""), 10) : null;
      return { rating, count };
    });

    // Click the "Reviews" tab
    const reviewsTab = page.locator('button[role="tab"]:has-text("Reviews")').first();
    if (await reviewsTab.isVisible().catch(() => false)) {
      await reviewsTab.click();
      await page.waitForTimeout(3000);
    }

    // Try sorting by Newest so latest reviews appear first
    const sortBtn = page.locator('button[aria-label*="Sort reviews"], button:has-text("Sort")').first();
    if (await sortBtn.isVisible().catch(() => false)) {
      await sortBtn.click().catch(() => {});
      await page.waitForTimeout(1000);
      const newestOption = page.locator('div[role="menuitemradio"]:has-text("Newest")').first();
      if (await newestOption.isVisible().catch(() => false)) {
        await newestOption.click().catch(() => {});
        await page.waitForTimeout(2500);
      }
    }

    // Scroll the reviews feed container to load more reviews
    for (let i = 0; i < 6; i++) {
      await page.evaluate(() => {
        const scrollable =
          document.querySelector('div.m6QErb.DxyBCb.kA9KIf.dS8AEf') ||
          document.querySelector('div[role="feed"]');
        if (scrollable) scrollable.scrollTop = scrollable.scrollHeight;
      });
      await page.waitForTimeout(1200);
    }

    // Expand any truncated "More" review buttons
    const moreButtons = page.locator('button.w8nwRe.kyuRq, button:has-text("More")');
    const moreCount = await moreButtons.count().catch(() => 0);
    for (let i = 0; i < Math.min(moreCount, 20); i++) {
      await moreButtons.nth(i).click().catch(() => {});
    }
    await page.waitForTimeout(800);

    // Scrape real review cards
    const scrapedReviews = await page.evaluate((mapsUrl) => {
      const cards = Array.from(document.querySelectorAll("div.jftiEf"));
      return cards
        .map((card, idx) => {
          const authorName =
            card.querySelector(".d4r55")?.textContent?.trim() || "";
          const photoEl = card.querySelector("img.NBa7we");
          const authorPhoto = photoEl ? photoEl.getAttribute("src") || "" : "";
          const starEl = card.querySelector('span.kvMYJc[role="img"]');
          const starLabel = starEl ? starEl.getAttribute("aria-label") || "" : "";
          const starMatch = starLabel.match(/(\d)/);
          const rating = starMatch ? parseInt(starMatch[1], 10) : 5;
          const relativeTime =
            card.querySelector(".rsqaWe")?.textContent?.trim() || "Recently";
          const text =
            card.querySelector(".wiI7pd")?.textContent?.trim() || "";

          return {
            id: "gmaps-" + idx + "-" + authorName.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12),
            authorName,
            authorPhoto,
            rating,
            relativeTime,
            text,
            authorUri: mapsUrl
          };
        })
        .filter((r) => r.authorName && r.text);
    }, existing.googleMapsUrl);

    console.log(`Found ${scrapedReviews.length} real reviews on Google Maps.`);

    // Merge newly scraped reviews with existing reviews (preserving all real reviews)
    const seen = new Set();
    const merged = [];

    for (const rev of scrapedReviews) {
      const key = makeKey(rev.authorName, rev.text);
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(rev);
      }
    }
    for (const rev of existing.reviews || []) {
      const key = makeKey(rev.authorName, rev.text);
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(rev);
      }
    }

    const updated = {
      ...existing,
      rating: summary.rating || existing.rating || 5.0,
      totalReviewCount: Math.max(
        summary.count || 0,
        existing.totalReviewCount || 0,
        merged.length
      ),
      lastSyncedAt: new Date().toISOString(),
      reviews: merged.length ? merged : existing.reviews
    };

    fs.writeFileSync(OUTPUT_FILE, JSON.stringify(updated, null, 2) + "\n", "utf-8");
    console.log(`Saved ${updated.reviews.length} total real reviews to reviews.json.`);
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error("Sync error (keeping existing reviews.json intact):", err.message);
  process.exit(0);
});
