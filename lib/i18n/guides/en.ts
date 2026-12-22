/**
 * Settings → Guides: how to open a free account with each storage provider
 * and get what the storage form needs. In the text, **Label** is a word on
 * the provider's site (kept left-to-right in every language) and `value` is
 * something to type or copy. Each provider's step keys match its pictures in
 * components/guides/<provider>.tsx.
 */
const en = {
  title: "Guides",
  intro:
    "Open a free account with a storage provider, then connect it here. Each guide goes through the provider's own pages, step by step.",
  drawnNote:
    "The pictures are redrawn from each provider's site as of December 2026. Their look can change over time; the names of buttons and fields usually stay the same.",
  freeLabel: "Free",
  cardLabel: "Credit card",
  timeLabel: "Takes about",
  stepsCount: "{n} steps",
  stepN: "Step {n}",
  openSite: "Open {name}",
  shotLabel: "Screenshot: {title}",
  connectTitle: "Connect it in Emanet",
  connectBody: "Open **{storage}**, tap **{add}** and fill in what you copied:",
  openStorage: "Open Storage",
  on: "On",
  off: "Off",
  otherTip:
    "Using another S3-compatible service? Gather the same five things from it: its https endpoint, its region (`us-east-1` if it has none), the bucket, a key ID and its secret. Turn on path-style only for self-hosted servers such as MinIO or SeaweedFS.",
  agent: {
    name: "How the agent works",
    summary: "Technical: how agent.js works with the dashboard, and how it reaches databases and folders on your VPS.",
  },
  providers: {
    b2: {
      name: "Backblaze B2",
      summary: "10 GB free for good, sign up with just an email.",
      intro:
        "Backblaze B2 is low-cost S3-compatible storage. The first 10 GB stay free for good, and signing up needs only an email.",
      free: {
        amount: "10 GB, always",
        card: "Not needed",
        time: "5 minutes",
        note: "Above 10 GB it's $6.95 per TB a month. Downloading up to 3× what you store is free, which covers restores.",
      },
      steps: {
        account: {
          title: "Create a free account",
          points: [
            "Open the sign-up page and type your email.",
            "Click **Get Started Free**, then open the link Backblaze emails you, in the same browser and within 15 minutes.",
            "Choose a password and a **Region**, accept the terms, and click **Create Account**.",
          ],
          warn: "The region can't be changed later. Pick the one closest to your servers: **EU Central** for Europe and the Middle East, otherwise **US West**, **US East** or **CA East**.",
        },
        bucket: {
          title: "Create a private bucket",
          points: [
            "Under **B2 Cloud Storage** open **Buckets** and click **Create a Bucket**. Give it a name no one else on Backblaze uses, e.g. `emanet-backups-7f3a`: lowercase letters, digits and dashes.",
            "Keep **Files in Bucket are** on **Private**.",
            "Leave **Object Lock** off: with it on, old backups can't be deleted when they expire.",
            "Click **Create a Bucket**.",
          ],
        },
        endpoint: {
          title: "Copy the endpoint",
          points: ["The new bucket's card shows its **Endpoint**, e.g. `s3.eu-central-003.backblazeb2.com`. Copy it."],
          tip: "The region is the part between `s3.` and `.backblazeb2.com`, here `eu-central-003`.",
        },
        key: {
          title: "Create an application key",
          points: [
            "Open **Application Keys** and click **Add a New Application Key**. Name it, e.g. `emanet`.",
            "In **Allow access to Bucket(s)** choose your bucket, and tick **Allow List All Bucket Names**.",
            "Keep **Type of Access** on **Read and Write**: backups are uploaded, checked and deleted with it.",
            "Leave the prefix and duration empty and click **Create New Key**.",
          ],
          warn: "Don't use the **Master Application Key**: it doesn't work with the S3 API.",
        },
        keys: {
          title: "Copy the two keys",
          points: ["**keyID** is the Key ID (not the keyName).", "**applicationKey** is the Secret key."],
          warn: "Backblaze shows the applicationKey only once. Copy it now; if it's lost, delete the key and make a new one.",
        },
      },
      values: {
        region: "The part of the endpoint between `s3.` and `.backblazeb2.com`. Typing it fills in the endpoint.",
        endpoint: "The bucket's **Endpoint**, with `https://` in front.",
        bucket: "The bucket's name.",
        keyId: "**keyID**.",
        secret: "**applicationKey**.",
      },
    },
    s3: {
      name: "Amazon S3",
      summary: "Free plan: $100–200 in credits for 6 months. Needs a card.",
      intro:
        "Amazon S3 is the original object storage. A new AWS account can take the **Free plan**: $100 in credits (up to $200), spent on what you use, for up to 6 months.",
      free: {
        amount: "$100–200 credits, 6 months",
        card: "Needed",
        time: "20 minutes",
        note: "S3 has no free storage of its own any more: it's about $0.023 per GB a month, paid from the credits. The Free plan never charges you, but after 6 months, or when the credits run out, the account closes and backups stop. Upgrade to the **Paid plan** before then.",
      },
      steps: {
        account: {
          title: "Create an AWS account",
          points: [
            "Open the sign-up page and fill in **Root user email address** and **AWS account name**.",
            "Click **Verify email address**, type the code AWS emails you, then choose the root password.",
          ],
        },
        plan: {
          title: "Pick the Free plan and finish signing up",
          points: [
            "Choose **Free plan**.",
            "Click **Continue**. Fill in your contact details and a card (AWS holds $1 for a few days to check it), confirm your phone by SMS, pick **Basic support - Free** and click **Complete sign up**.",
          ],
          tip: "The account is usually ready in minutes, sometimes up to 24 hours. Turn on MFA for the root user, and don't use it for everyday work.",
        },
        bucket: {
          title: "Create a bucket",
          points: [
            "Open **S3** in the console. In the top bar pick the region closest to your servers, e.g. **Europe (Frankfurt)**, which is `eu-central-1`.",
            "Click **Create bucket**, keep **General purpose**, and type a name no one else on AWS uses, e.g. `emanet-backups-7f3a`.",
            "Keep **Block all public access** on and **Bucket Versioning** on **Disable**. Leave encryption as it is (SSE-S3).",
            "Click **Create bucket**.",
          ],
          tip: "Optional, saves money: in the bucket's **Management** tab, add a lifecycle rule with **Delete incomplete multipart uploads** after 7 days.",
        },
        policy: {
          title: "Create a policy for this bucket only",
          points: [
            "Search for **IAM**, open **Policies** and click **Create policy**.",
            "Switch the **Policy editor** to **JSON**.",
            "Replace everything in it with the policy below. Type your bucket's name first.",
            "Click **Next**, name it `EmanetBackups`, and click **Create policy**.",
          ],
        },
        user: {
          title: "Create a user for Emanet",
          points: [
            "In **IAM** open **Users** and click **Create user**. Name it `emanet`, leave console access off and click **Next**.",
            "Choose **Attach policies directly**.",
            "Search for `EmanetBackups` and tick it.",
            "Click **Next**, then **Create user**.",
          ],
        },
        accessKey: {
          title: "Create an access key",
          points: [
            "Open the user `emanet`, go to the **Security credentials** tab and click **Create access key**.",
            "Choose **Other** as the use case.",
            "Click **Next**, then **Create access key**.",
          ],
        },
        keys: {
          title: "Copy the two keys",
          points: [
            "**Access key** is the Key ID.",
            "Click **Show** and copy the **Secret access key**: it's the Secret key.",
            "Click **Download .csv file** and keep it in your password manager.",
          ],
          warn: "AWS shows the secret only on this page. Never make access keys for the root user.",
        },
      },
      policyBucket: "Your bucket's name",
      policyHint: "It's filled into the policy below.",
      values: {
        region: "The region code, e.g. `eu-central-1`, not its name “Europe (Frankfurt)”. Typing it fills in the endpoint.",
        endpoint: "`https://s3.<region>.amazonaws.com`.",
        bucket: "The bucket's name.",
        keyId: "**Access key**.",
        secret: "**Secret access key**.",
      },
    },
    r2: {
      name: "Cloudflare R2",
      summary: "10 GB free every month, downloads always free. A card is needed to turn it on.",
      intro:
        "Cloudflare R2 is S3-compatible storage with no download fees. Every month the first 10 GB stored and millions of requests are free.",
      free: {
        amount: "10 GB every month",
        card: "Needed to turn R2 on",
        time: "10 minutes",
        note: "Above 10 GB it's $0.015 per GB a month ($0.0185 for subscriptions started from January 2027). Downloads are always free. Only the **Standard** storage class is in the free tier.",
      },
      steps: {
        account: {
          title: "Create a free account",
          points: [
            "Open the sign-up page and enter your email and a password.",
            "Click **Create Account**, then open the link Cloudflare emails you.",
          ],
        },
        enable: {
          title: "Turn on R2",
          points: [
            "In the sidebar open **Storage & databases** → **R2 object storage**.",
            "Add the R2 subscription and finish the checkout. It's $0 while you stay in the free tier, but Cloudflare asks for a card or PayPal.",
          ],
          tip: "Cloudflare won't make R2 keys until this is done.",
        },
        bucket: {
          title: "Create a bucket",
          points: [
            "Click **Create bucket** and name it, e.g. `emanet-backups`.",
            "Leave **Location** on **Automatic**. The EU jurisdiction works too, but then use the EU endpoint later.",
            "Keep the storage class on **Standard**: Infrequent Access isn't free, keeps files at least 30 days and charges for reading.",
            "Click **Create bucket**.",
          ],
        },
        token: {
          title: "Create an API token",
          points: [
            "Back on **R2 object storage**, find **API Tokens** under **Account Details** and click **Manage**, then **Create Account API token**. Name it `Emanet`.",
            "Choose **Object Read & Write**.",
            "Choose **Apply to specific buckets only** and pick your bucket.",
            "Keep the TTL on **Forever** and click **Create Account API Token**.",
          ],
          tip: "If the connection test stops at the bucket check with AccessDenied, make a new token with **Admin Read & Write** instead.",
        },
        keys: {
          title: "Copy the keys and the endpoint",
          points: [
            "**Access Key ID** is the Key ID.",
            "**Secret Access Key** is the Secret key.",
            "Copy the **Default** endpoint, or the EU one if your bucket is in the EU jurisdiction.",
          ],
          warn: "The secret is shown only once. The token value above the keys isn't needed.",
        },
      },
      values: {
        region: "`auto`. Choosing Cloudflare R2 fills it in.",
        endpoint:
          "The S3 endpoint shown with the keys, ending in `.com`. A bucket's settings show it with `/<bucket>` at the end: leave that part off.",
        bucket: "The bucket's name.",
        keyId: "**Access Key ID**.",
        secret: "**Secret Access Key**.",
      },
    },
    drive: {
      name: "Google Drive",
      summary: "15 GB free with a Google account, no card. Good for small backups.",
      intro:
        "Emanet can keep backups in a folder of your own Google Drive. Google asks for a small one-time setup: a free project of yours that Emanet signs in through.",
      free: {
        amount: "15 GB, always",
        card: "Not needed",
        time: "10 minutes",
        note: "The 15 GB are shared with Gmail and Google Photos, and a paid Google One or Workspace plan adds more. For large backups, or as your only copy, a bucket such as Backblaze B2 suits better: it's faster, and separate from your personal account.",
      },
      steps: {
        project: {
          title: "Create a project and turn on Google Drive",
          points: [
            "Open Google Cloud and sign in. In the project list at the top click **New project**, name it `Emanet` and click **Create**. Make sure it's the selected project.",
            "Search for **Google Drive API** and open it.",
            "Click **Enable**.",
          ],
        },
        consent: {
          title: "Set up the sign-in screen",
          points: [
            "Open **Google Auth Platform** and click **Get started**. Type `Emanet` as the app name and pick your email.",
            "Under **Audience** choose **External**, add your email as the contact, agree to the policy and click **Create**.",
            "Then open **Audience** in the sidebar and click **Publish app**, so it says **In production**.",
          ],
          warn: "Don't skip **Publish app**. While the app is in **Testing**, Google ends the sign-in after 7 days and your backups stop.",
        },
        client: {
          title: "Create the client",
          points: [
            "Open **Clients** and click **Create client**.",
            "As **Application type** choose **Web application**, and name it `Emanet`.",
            "Under **Authorized redirect URIs** click **Add URI** and paste the address below, exactly as it is.",
            "Click **Create**.",
          ],
          tip: "Google takes only `https://` addresses with a domain name (or `http://localhost`). An address that is only an IP doesn't work.",
        },
        keys: {
          title: "Copy the client ID and secret",
          points: ["**Client ID** ends in `.apps.googleusercontent.com`.", "**Client secret** starts with `GOCSPX-`."],
          warn: "Google shows the secret only once. If it's lost, open the client and add a new secret.",
        },
      },
      values: {
        folder: "Any name. Emanet makes the folder itself.",
        clientId: "**Client ID**.",
        secret: "**Client secret**.",
        after:
          "Tap **{save}**, choose your Google account, and allow Emanet to see and manage the files it creates. If Google says it hasn't verified the app, that's your own project: click **Advanced**, then **Go to Emanet**.",
        blocked:
          "Did Google say **Access blocked** with **Error 403: access_denied**? Your client ID and secret are fine: the app is still in **Testing**. In Google Cloud, with the same project selected, open **Google Auth Platform**, then **Audience**, and click **Publish app** so it says **In production**. Then connect again from Emanet.",
      },
    },
    other: {
      name: "Tigris",
      summary: "5 GB free for good, no card. Connects as Other S3.",
      intro:
        "Tigris is S3-compatible storage with a free tier that doesn't run out and needs no card. In Emanet it's connected as **Other S3**.",
      free: {
        amount: "5 GB every month",
        card: "Not needed",
        time: "5 minutes",
        note: "Each month also includes 10,000 writes and 100,000 reads, and downloads have no fees. Backups upload in 16 MB pieces, one write each, so the writes last well past 5 GB. A good second home for a copy of your backups.",
      },
      steps: {
        account: {
          title: "Create a free account",
          points: [
            "Open the Tigris console and sign up with Google, GitHub, or an email and password.",
            "Click **Sign up**. With email, open the link in the **Verify your email** message.",
          ],
        },
        bucket: {
          title: "Create a private bucket",
          points: [
            "Open **Buckets**, click **Create bucket** and keep **Start fresh**. Give it a name no one else uses, e.g. `emanet-backups-7f3a`.",
            "Leave **Public** off, so the bucket stays private, and **Enable snapshot** off.",
            "In **Advanced settings** keep the location **Global** and the tier **Standard**.",
            "Click **Create bucket**.",
          ],
        },
        key: {
          title: "Create an access key for the bucket",
          points: [
            "Tigris opens **Set up an access key** straight away. Keep **New key** and choose **Read-write access key**.",
            "Name it `emanet`.",
            "Click **Create key**.",
          ],
          tip: "Missed that screen? Open **Access keys** → **Create access key**, then in **Manage key permissions** → **Bucket permissions** give it **Read-write** on your bucket.",
        },
        keys: {
          title: "Copy the keys and the endpoint",
          points: [
            "**Access key ID** (starts with `tid_`) is the Key ID.",
            "**Secret access key** (starts with `tsec_`) is the Secret key.",
            "**Endpoint URL S3** is the endpoint: `https://t3.storage.dev`. Not the IAM one.",
            "**Region** is `auto`.",
          ],
          warn: "The secret is shown only once. If it's lost, delete the key and make a new one.",
        },
      },
      values: {
        region: "`auto`.",
        endpoint: "**Endpoint URL S3**: `https://t3.storage.dev`.",
        bucket: "The bucket's name.",
        keyId: "**Access key ID**.",
        secret: "**Secret access key**.",
      },
    },
  },
};

export type GuidesDict = typeof en;
export default en;
