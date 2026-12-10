# Merch Machine

Upload a design and Merch Machine puts it on T-shirts, hoodies, sweatshirts, mugs, stickers and tote bags in your Printify store. It sizes the design for each product, writes the title, description and tags, sets prices that make a profit on every size, publishes the products and hands you a pay link for each one.

What it does for you:

- **Batch upload**: drop in one design or a whole folder's worth and it makes every product for each one.
- **Print-quality check** before anything is made: each design is marked sharp, small for shirts, or too small, and it warns you when there's no transparent background.
- **Your profit, your way**: set what you keep per sale for each product. Every size is priced to cover Printify's cost plus your profit.
- **Ready-to-post captions**: one tap writes a social caption with the design's name, the buy link and hashtags, and copies it.

It runs on your own free accounts. Nobody else sees your store, your designs or your sales.

**You need a license code to use it.** You get one when you buy Merch Machine. Without a code the app stays locked.

## Set it up (about 15 minutes, all from your phone)

Full step-by-step guide with pictures: **https://outlaw-c.vercel.app/merch-machine-setup.html**

The short version:

1. Have these ready: a free GitHub account, a free Vercel account, a Printify account with a Pop-Up Store, your Printify token and your license code.
2. Tap the button below and sign in to Vercel with GitHub.

   [![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Ftheveilbyanna%2Fmerch-machine&project-name=merch-machine&repository-name=merch-machine&env=ADMIN_KEY%2CPRINTIFY_TOKEN%2CLICENSE_CODE%2CBRAND_NAME&envDescription=Your%20admin%20key%20%28make%20up%20a%20password%2C%208%2B%20characters%29%2C%20your%20Printify%20token%2C%20the%20license%20code%20from%20your%20welcome%20page%2C%20and%20your%20brand%20name.&envLink=https%3A%2F%2Foutlaw-c.vercel.app%2Fmerch-machine-setup.html&stores=%5B%7B%22type%22%3A%22blob%22%2C%22access%22%3A%22public%22%7D%5D)

3. Fill in the four boxes:
   - **ADMIN_KEY**: make up a password (8 characters or more). You type it to open your Merch Machine.
   - **PRINTIFY_TOKEN**: your Printify personal access token (Printify → My profile → Connections).
   - **LICENSE_CODE**: the code on your welcome page (it shows right after you pay), like `MM-XXXX-XXXX-XXXX-XXXX`.
   - **BRAND_NAME**: your brand or shop name. It goes into your product listings.
4. Tap **Deploy**, wait about a minute, then open your new site and enter your admin key.

## Optional settings

Add these in Vercel → your project → Settings → Environment Variables, then redeploy:

- `BRAND_VIBE`: a few words about your style, like `funny dog mom gifts`. The AI uses it when it writes your listings.
- `BRAND_TAGS`: up to 6 search tags added to every product, separated by commas.
- `AI_MODEL`: the AI Gateway model that writes listings. Default `anthropic/claude-haiku-5.5`.
- `POPUP_STORE_URL`: your Pop-Up Store link, like `https://yourstore.printify.me`. You can also paste it in the app.

## What it costs to run

- Merch Machine itself: one-time purchase, no monthly fee.
- Vercel: the free Hobby plan runs it. Vercel's free plan is meant for personal, non-commercial projects; if your store is a business, Vercel's terms call for the Pro plan.
- AI-written listings use Vercel AI Gateway on your account, which comes with a small free monthly credit. If it runs out, Merch Machine writes simpler listings on its own.
- Printify charges you for each item only when a customer orders it. Your prices are set above that cost.

## License

Single-user license. See [LICENSE.md](LICENSE.md).
