# Pearl Cars — 100% Free Self-Owned Google Reviews Marquee (GitHub)

No Google Cloud API key. No SociableKIT. No monthly fees. Runs 24/7 automatically on GitHub.

## Beginner Setup (5 Minutes, No Coding Needed)

1. **Create a free GitHub account** at https://github.com if you don't have one.
2. **Create a new Public repository** named `pearl-cars-reviews`.
3. **Upload all files from this ZIP** into the repository (click **Add file → Upload files**, drag all files & folders including `.github/`, then click **Commit changes**).
4. **Turn on GitHub Pages** (so your marquee has a free live URL):
   - Go to **Settings → Pages**
   - Under **Branch**, choose `main` and `/ (root)`, then click **Save**.
   - After ~1 minute, your live marquee will be at:
     `https://YOUR-USERNAME.github.io/pearl-cars-reviews/`
5. **Turn on Daily Auto-Sync**:
   - Go to **Actions** tab → click **I understand my workflows, go ahead and enable them**.
   - Click **Daily Sync Pearl Cars Google Reviews → Run workflow** to test it right away!
   - From now on, GitHub automatically checks Google Maps every day at 06:00 UTC and updates `reviews.json`.
6. **Show it on `pearlcars.ie`**:
   Paste this single line where you want the marquee on your site:
   ```html
   <iframe src="https://YOUR-USERNAME.github.io/pearl-cars-reviews/" style="width:100%;height:560px;border:none;overflow:hidden;" loading="lazy" title="Pearl Cars Google Reviews"></iframe>
   ```
