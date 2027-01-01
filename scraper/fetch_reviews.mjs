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

async function fetchViaPlacesApi(apiKey) {
  console.log("Fetching live reviews via Google Places API (New)...");
  const res = await fetch(
    `https://places.googleapis.com/v1/places/${encodeURIComponent(PLACE_ID)}`,
    {
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": "displayName,rating,userRatingCount,reviews,googleMapsUri"
      }
    }
  );
  if (!res.ok) throw new Error(`Places API HTTP ${res.status}`);
  const data = await res.json();
  const reviews = (data.reviews || []).map((r, i) => ({
    id: `gapi-${i}-${Date.now()}`,
    authorName: r.authorAttribution?.displayName || "Google Reviewer",
    authorPhoto: r.authorAttribution?.photoUri || "",
    rating: r.rating || 5,
    relativeTime: r.relativePublishTimeDescription || "Recently",
    text: r.text?.text || r.originalText?.text || "",
    authorUri: r.authorAttribution?.uri || data.googleMapsUri || MAPS_URL
  }));
  if (!reviews.length) throw new Error("Places API returned 0 reviews.");
  saveJson({
    rating: data.rating,
    totalReviewCount: data.userRatingCount,
    googleMapsUrl: data.googleMapsUri,
    reviews
  });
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

    // Pre-accept Google consent cookie so EU consent screen doesn't block headless Chromium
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
    console.log("Loaded page title:", await page.title());

    // Dismiss any remaining consent button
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

    // Click Reviews tab (try multiple selectors)
    const tabSelectors = [
      'button[role="tab"]:has-text("Reviews")',
      'button[aria-label*="Reviews"]',
      'button.HHrUdb'
    ];
    let openedReviews = false;
    for (const sel of tabSelectors) {
      const el = page.locator(sel).first();
      if (await el.isVisible().catch(() => false)) {
        await el.click().catch(() => {});
        openedReviews = true;
        console.log("Opened Reviews tab using:", sel);
        await page.waitForTimeout(3500);
        break;
      }
    }

    if (!openedReviews) {
      console.log("Warning: Reviews tab button not visible (Google may be showing Limited View on this IP).");
    }

    // Sort by Newest if available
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

    // Scroll until ALL reviews stop loading
    let prevCount = 0;
    let stableRounds = 0;
    for (let i = 0; i < 30; i++) {
      const count = await page.evaluate(() => {
        const cards = document.querySelectorAll("div.jftiEf, div[data-review-id]");
        let scroller = document.querySelector("div.m6QErb.DxyBCb.kA9KIf.dS8AEf");
        if (!scroller && cards.length) {
          let p = cards[0].parentElement;
          while (p) {
            if (p.scrollHeight > p.clientHeight + 20) {
              scroller = p;
              break;
            }
            p = p.parentElement;
          }
        }
        if (scroller) scroller.scrollTop = scroller.scrollHeight;
        return cards.length;
      });
      if (count > prevCount) {
        prevCount = count;
        stableRounds = 0;
      } else {
        stableRounds += 1;
        if (stableRounds >= 3 && count > 0) break;
      }
      await page.waitForTimeout(1200);
    }

    // Expand every "More" button so complete text is captured
    await page.evaluate(() => {
      document
        .querySelectorAll('button.w8nwRe, button.kyuRq, div.jftiEf button[aria-expanded="false"]')
        .forEach((b) => {
          if (/more/i.test(b.textContent || "")) b.click();
        });
    });
    await page.waitForTimeout(1200);

    // Extract all complete reviews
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
      throw new Error(
        "Google Maps returned 0 reviews to GitHub's datacenter IP (Limited View / bot block)."
      );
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

async function main() {
  const apiKey = (process.env.GOOGLE_API_KEY || "").trim();
  if (apiKey) {
    await fetchViaPlacesApi(apiKey);
  } else {
    await fetchViaPlaywright();
  }
}

main().catch((err) => {
  console.error("SYNC FAILED:", err.message);
  process.exit(1);
});
