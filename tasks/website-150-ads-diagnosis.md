# $150 website ads: why no traction (diagnosis, 2026-12-02)

Read-only check. Nothing was changed in Meta, the site or GHL.

## Update: the straight-to-checkout ads (Devon, 2026-12-02)
Devon: since the ads switched to sending people straight to the checkout page (around Nov 30), there are clicks but no one buys.

**Where they drop: on our page, before typing a name, not at Square.**
- Real `website-picked` contacts since Nov 30: **0**. The only one is the "Try" test.
- Calls to `/api/website-start` in the last 24h (all the logs keep): **0**. Every "Lock in my site" tap that gets past the form check calls this, so nobody got that far.
- The Square link works (opens Square checkout, checked today). Square is not the problem.
- Page visits can't be counted on our side: Vercel Web Analytics is off for this project and plain page loads aren't logged. Meta's "landing page views" will give that number.

**What a phone visitor sees (checked at 375px wide):**
- The page is **7.5 phone screens long**. The only buy button ("Lock in my site: $150") is **6.6 screens down**, after a video, 14 style cards in 3 groups, and a name/phone/email form.
- The first screen is a headline, a video and a chat pop-up that covers part of the page. There's no price, no reason to trust us and no button.
- Every sample is a made-up business. Nothing on the page shows a real customer, real review or real person behind the offer, and it asks a stranger for $150 on a card.
- If someone taps the button without picking a style, the page jumps to the top, but the "Pick a style first" message is down by the button, so they never see it.

**Why clicks don't turn into sales (ranked):**
1. **Asking a cold stranger for $150 on the first visit.** Someone who just scrolled past an ad has never heard of us. Without a cheaper first step (leave a number, get a call), most people leave. This is the main reason.
2. **Too much to do before the button.** 14 choices and 6+ screens of scrolling. Most phone visitors never reach the button.
3. **Possibly not real clicks.** If the ads run on Audience Network or optimize for link clicks, many "clicks" are accidental taps that never load the page. **Needs Meta: compare link clicks with landing page views, and check placements and the optimization event.**

**Fixes (ranked):**
| # | Fix | Cost | Why |
|---|---|---|---|
| 1 | **Add a "text me about my $150 site" step** (name + phone, top of page, or switch the ad back to the instant form) and **Devon calls or texts within 5 minutes**. Take payment on the call with the Square link. | $0 to build, about 1 hour | People pay $150 after a 3-minute talk with a real person, not on a cold page. Turns the clicks we already pay for into conversations. |
| 2 | **Shorten the page:** price, guarantee and button on the first screen; show only the 3–4 looks for the trade the ad targets; sticky "Lock in $150" button; fix the hidden error message; chat pop-up delayed. | $0 to build | Gets more of the visitors who are ready to buy to the button. |
| 3 | **Fix what the ads buy:** optimize for landing page views or InitiateCheckout (not link clicks), Facebook + Instagram feeds only (no Audience Network), $20–25/day for 7 days. | about $150 in ads | Makes sure the clicks are real people who load the page. Confirm with Meta numbers first. |

### Devon's corrections and decision (2026-12-02)
- The price is on the first screen in the step chips ("2. Pay $150"). A clearer "$150 website" line at the top is optional.
- **No calls for $150.** Not worth the time; the GHL chat bot answers questions. Fix 1 above (call-me step) is dropped.
- **Pause the ads now** (Devon does it in Ads Manager; this session is read-only and Meta isn't connected) and relaunch after the holidays.

### Next version: "see your new website first" (from the Sean Standberry video, parked plan in the main session)
Owner types in their business name (and web address if they have one), picks one of our looks (or "build me one"), and sees **their own site** in about a minute, filled with their real info. To keep it: name, phone, email, then "Claim it for $150" to Square. Max 2 builds per phone/email.
- **Why it fits what we found:** it gives a free first step that captures a phone number, and they've seen their own site before they're asked for $150. No calls needed.
- **Build:** our own templates on Vercel (preview = what $150 delivers), GHL for the lead, tags and follow-up texts. Not GHL AI Studio for this one (its pages wouldn't match our templates).
- **Not in 2 days:** building, testing and getting new ads approved takes longer than the days left, and $10/day for 2 days can't show anything. Build it in December, relaunch after the holidays at $20–25/day for 7+ days.

Draft ad copy (no "marketing", only true once the tool is live):
- **Hook:** "See your new website before you pay a cent."
- **Primary text:** "Type in your business name. In about a minute you'll see your new website, with your name, your services and your info on it. Like it? It's yours for $150. Want us to host it? $15/mo, optional."
- **Has a site already:** "Is your website losing you calls? Type in your web address and see the new version in 60 seconds. Free to look, $150 to keep."
- **Headline:** "See it free. Keep it for $150."

---

(Below: first pass, written before Devon said the ads now go straight to checkout.)

## Status of this report
- **Funnel side (site + GHL): done.** Numbers below are counted, not estimated.
- **Meta side: still blocked.** The official Meta Ads connector (`meta-ads`) shows "needs sign-in" in this session, so I could not pull spend, reach, CPM, CTR or results. Devon: type `/mcp` in this session and sign in to **meta-ads**, then I fill in section 2. Until then, the ad numbers here come from the plan in `tasks/todo.md`, not from Meta.

## 1. What the funnel numbers say (Nov 24 to Dec 2)

The campaign as planned (`tasks/todo.md`, 2026-11-24): **"Website $150 - Mobile AL - Test"**, campaign 52774117484490, **$100 lifetime, Nov 24 to Dec 4**, Mobile AL +25 mi, 4 image ads (web-three, web-calls, web-what, web-nofees), objective = **Meta instant lead form** ("Website $150 v1"). The ad does not send people to the website. GHL texts them a link to the picker after they fill in the form.

| Step | Count | Source |
|---|---|---|
| Meta lead form submits that reached GHL | **2** (James P., Nov 28; Cher O., Nov 30) | GHL contacts added since Nov 24 |
| Got a text with the pick-a-look link | **2** (James by hand on Nov 29, because the form was **not connected to GHL** when he signed up; Cher automatically) | GHL conversations |
| Replied to the text | **0** | GHL conversations |
| Picked a look (`website-picked`) | **0 real** (1 tag exists, but it's a test: name "Try", try@gmail.com, 212 number, Nov 30, sent using Cher's link) | GHL notes |
| Custom request (`website-custom`) | **0** | GHL tag search |
| Paid and sent details (`website-intake`) | **0** | GHL tag search |
| Reminder text after 1 day (workflow step) | **0 sent** (Cher's thread has only the first text) | GHL conversations |

Other contacts in that window (Messenger lead, website chat guest, 2 "replied") are not tagged to this offer.

**Page check (live, today):** creativelygrow.com/website-start loads in about 1.2s, the Meta pixel (4715176032136302) loads and fires PageView, and the video and all 14 looks show. InitiateCheckout fires only after someone submits the pick form, and Purchase fires on the details page. The pixel has only been on these pages **since Nov 30** (commit 78f96802), so the first 6 days of the campaign left no site data in Meta. No lead event fires on the site, since leads come from the Meta form.

## 2. Meta numbers (to fill once meta-ads is signed in)
Pull since launch, by campaign, ad set and ad: spend, impressions, reach, frequency, CPM, link CTR, clicks, form opens, leads, cost per lead, plus objective, optimisation event, placements and targeting. Work out the rates from raw counts.

## 3. Top 3 likely causes (ranked)

1. **The test is too small to tell anything.** $100 over 10 days is about $10 a day, in one small city (Mobile +25 mi). For a local service offer that usually buys a handful of leads at best, and 2 is roughly in line with that. This is "not enough delivery to judge", not proof that the offer fails. *(Confirm with Meta spend and reach.)*
2. **Leads got lost after the form.** Of the 2 leads, one waited more than a day because the form wasn't hooked up to GHL. The other got one text and no reminder. That text's link has an unencoded phone number with spaces in it (`p=(251) 943-2563`), so on many phones the tappable part stops at `(251)` and the rest shows as plain text. Neither lead got a call. A $150 buyer from a cold ad needs a human touch within minutes, not one automated text.
3. **Too many steps between the ad and the money.** Ad, then form, then wait for a text, then tap the link, then pick from 14 looks, then type name, phone and email again, then go to Square. Each step loses people. The form also sets low intent ("Devon will text you shortly") and asks for no email, so nothing else follows up.

(Creative or hook quality can't be judged until the Meta CTR and cost-per-lead numbers are in.)

## 4. Three fixes, ranked

| # | Fix | Cost | Why first |
|---|---|---|---|
| 1 | **Call every Meta lead within 5 minutes** (GHL alert to Devon plus a missed-call text-back), fix the link (drop the `p=` and `n=` details, keep `?c=`), and check why the 1-day reminder didn't send. | $0, about 1 hour | We already paid for these leads. Turning 2 leads into 1 sale is cheaper than buying 10 more. |
| 2 | **Give the test enough money to answer the question:** $20 to $25 a day for 7 days (about $150 total) on the best ad by cost per lead, still on the lead form, wider area (Mobile + Baldwin County, or add Tampa Bay). | about $150 | Gives roughly 10 to 20 leads, enough to tell whether the offer sells. Only worth doing after fix 1 is in. |
| 3 | **Shorten the path:** send ad clicks straight to /website-start (pixel now live), with the event set to InitiateCheckout. Or keep the form and have the GHL text link straight to the Square checkout, picking the look afterwards. | $0 build plus the same ad spend | Fewer steps between "I want this" and "$150 paid". Needs pixel data first, so it comes after fix 2. |

## Not verified
- Every Meta number (connector not signed in).
- Whether the campaign actually ran on the planned budget and dates, or was changed after Nov 24.
- Why the 1-day reminder didn't fire for Cher (the workflow was republished on Nov 30 at 02:22 UTC, 24 minutes after she came in. That may have dropped her from the wait step).
