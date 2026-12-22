import { Flame } from "lucide-react";
import {
  A,
  Btn,
  Card,
  Choice,
  Console,
  Faint,
  H1,
  H2,
  Head,
  HeadItem,
  Input,
  KV,
  Label,
  Mark,
  Modal,
  Mono,
  Notice,
  Row,
  Shot,
  Side,
  SignUp,
  Split,
  Text,
} from "./shot";
import type { GuideDef } from "./types";

/** Backblaze B2: the sign-up page and the classic B2 web console. */

const BUCKET = "emanet-backups-7f3a";
const ENDPOINT = "s3.eu-central-003.backblazeb2.com";
const KEY_ID = "003a1b2c3d4e5f60000000001";

function Logo() {
  return (
    <>
      <Flame aria-hidden className="size-4 fill-[var(--s-brand)] text-[var(--s-brand)]" />
      <span className="text-[var(--s-ink)]">Backblaze</span>
    </>
  );
}

function B2Head() {
  return (
    <Head logo={<Logo />}>
      <HeadItem hideNarrow>Help</HeadItem>
      <HeadItem>My Settings ▾</HeadItem>
    </Head>
  );
}

const side = (active: "Buckets" | "Application Keys") => [
  { label: "Account", title: true },
  "Overview",
  "Billing",
  { label: "B2 Cloud Storage", title: true },
  { label: "Buckets", active: active === "Buckets" },
  "Browse Files",
  { label: "Application Keys", active: active === "Application Keys" },
  "Caps & Alerts",
  "Cloud Replication",
  "Reports",
];

/** The buckets page, behind a dialog or on its own. */
function BucketsPage({ created = false, markEndpoint }: { created?: boolean; markEndpoint?: number }) {
  return (
    <Console head={<B2Head />} side={<Side items={side("Buckets")} />}>
      <Split>
        <H1>B2 Cloud Storage Buckets</H1>
        <Btn kind="link">+ Create a Bucket</Btn>
      </Split>
      {created ? (
        <Card>
          <Split>
            <H2>{BUCKET}</H2>
            <Text tone="small">Upload/Download</Text>
          </Split>
          <KV
            items={[
              ["Bucket ID:", <Mono key="id">4a5b6c7d8e9f0a1b2c3d4e5f</Mono>],
              ["Type:", "Private"],
              ["File Lifecycle:", "Keep all versions"],
              ["Current Files:", "0"],
              ["Current Size:", "0 bytes"],
              [
                "Endpoint:",
                markEndpoint ? (
                  <Mark key="e" n={markEndpoint} inline>
                    <span>
                      <Mono>{ENDPOINT}</Mono>
                    </span>
                  </Mark>
                ) : (
                  <Mono key="e">{ENDPOINT}</Mono>
                ),
              ],
              ["Encryption:", "Enabled (SSE-B2)"],
            ]}
          />
          <Row>
            <A>Bucket Settings</A>
            <A>Lifecycle Settings</A>
            <A>Object Lock: Disabled</A>
            <A>Event Notifications</A>
          </Row>
        </Card>
      ) : (
        <Card>
          <Faint widths={["40%", "70%", "55%"]} />
        </Card>
      )}
    </Console>
  );
}

function AccountShot({ label }: { label: string }) {
  return (
    <Shot url="www.backblaze.com/sign-up/cloud-storage" brand="b2" label={label} site>
      <Head logo={<Logo />}>
        <HeadItem hideNarrow>Pricing</HeadItem>
        <HeadItem>Sign In</HeadItem>
      </Head>
      <SignUp
        pitch={
          <>
            <strong>Create your B2 Cloud Storage account</strong>
            <Text tone="muted">Start with 10 GB free. No credit card required.</Text>
            <Faint widths={["90%", "65%"]} />
          </>
        }
      >
        <H2>Sign up for B2 Cloud Storage</H2>
        <Mark n={1}>
          <div className="p-1">
            <Input label="Email" value="you@example.com" />
          </div>
        </Mark>
        <Mark n={2}>
          <span className="flex">
            <Btn>
              <span className="w-full text-center">Get Started Free</span>
            </Btn>
          </span>
        </Mark>
        <Text tone="small">No credit card required.</Text>
        <Mark n={3}>
          <div className="flex flex-col gap-2 p-1">
            <Input label="Password" value="x" password />
            <Input label="Region" value="EU Central" select hint="Your data is stored in this region. This can't be changed later." />
          </div>
        </Mark>
      </SignUp>
    </Shot>
  );
}

function BucketShot({ label }: { label: string }) {
  return (
    <Shot url="secure.backblaze.com/b2_buckets.htm" brand="b2" label={label}>
      <Modal
        behind={<BucketsPage />}
        title="Create a Bucket"
        foot={
          <>
            <Btn kind="secondary">Cancel</Btn>
            <Mark n={4} inline start>
              <Btn>Create a Bucket</Btn>
            </Mark>
          </>
        }
      >
        <Mark n={1}>
          <div className="p-1">
            <Input label="Bucket Unique Name" value={BUCKET} hint="Lowercase letters, numbers and dashes. Unique across all of Backblaze." />
          </div>
        </Mark>
        <Mark n={2}>
          <div className="flex flex-col gap-1.5 p-1">
            <Label>Files in Bucket are:</Label>
            <Row>
              <Choice on label="Private" />
              <Choice label="Public" />
            </Row>
          </div>
        </Mark>
        <Label>Default Encryption:</Label>
        <Text tone="muted">Enabled (SSE-B2), on for every new bucket</Text>
        <Mark n={3}>
          <div className="flex flex-col gap-1.5 p-1">
            <Label>Object Lock</Label>
            <Row>
              <Choice on label="Disable" />
              <Choice label="Enable" />
            </Row>
          </div>
        </Mark>
      </Modal>
    </Shot>
  );
}

function EndpointShot({ label }: { label: string }) {
  return (
    <Shot url="secure.backblaze.com/b2_buckets.htm" brand="b2" label={label}>
      <BucketsPage created markEndpoint={1} />
    </Shot>
  );
}

function KeyShot({ label }: { label: string }) {
  return (
    <Shot url="secure.backblaze.com/app_keys.htm" brand="b2" label={label}>
      <Modal
        behind={
          <Console head={<B2Head />} side={<Side items={side("Application Keys")} />}>
            <Split>
              <H1>Application Keys</H1>
              <Btn>Add a New Application Key</Btn>
            </Split>
            <Card>
              <Faint widths={["35%", "75%", "60%"]} />
            </Card>
          </Console>
        }
        title="Add Application Key"
        foot={
          <>
            <Btn kind="secondary">Cancel</Btn>
            <Mark n={4} inline start>
              <Btn>Create New Key</Btn>
            </Mark>
          </>
        }
      >
        <Mark n={1}>
          <div className="p-1">
            <Input label="Name of Key:" value="emanet" />
          </div>
        </Mark>
        <Mark n={2}>
          <div className="flex flex-col gap-1.5 p-1">
            <Input label="Allow access to Bucket(s):" value={BUCKET} select />
            <Choice box on label="Allow List All Bucket Names" />
          </div>
        </Mark>
        <Mark n={3}>
          <div className="flex flex-col gap-1.5 p-1">
            <Label>Type of Access:</Label>
            <Row>
              <Choice on label="Read and Write" />
              <Choice label="Read Only" />
              <Choice label="Write Only" />
            </Row>
          </div>
        </Mark>
        <Input label="File name prefix:" placeholder="(optional)" />
        <Input label="Duration (seconds):" placeholder="(optional)" />
      </Modal>
    </Shot>
  );
}

function KeysShot({ label }: { label: string }) {
  return (
    <Shot url="secure.backblaze.com/app_keys.htm" brand="b2" label={label}>
      <Console head={<B2Head />} side={<Side items={side("Application Keys")} />}>
        <Split>
          <H1>Application Keys</H1>
          <Btn>Add a New Application Key</Btn>
        </Split>
        <Notice tone="info">
          <b>Success! Your new application key has been created.</b> It will only appear here once.
        </Notice>
        <Card>
          <KV
            items={[
              [
                "keyID:",
                <Mark key="id" n={1} inline>
                  <span>
                    <Mono>{KEY_ID}</Mono>
                  </span>
                </Mark>,
              ],
              ["keyName:", "emanet"],
              [
                "applicationKey:",
                <Mark key="k" n={2} inline>
                  <span>
                    <Mono>K003xQ7pR2mZ8vB4nL6tY1wE9sD5fH3</Mono>
                  </span>
                </Mark>,
              ],
            ]}
          />
          <Text tone="small">Copy to Clipboard</Text>
        </Card>
      </Console>
    </Shot>
  );
}

export const b2Guide: GuideDef<"b2"> = {
  provider: "B2",
  brand: "b2",
  signUpUrl: "https://www.backblaze.com/sign-up/cloud-storage",
  steps: [
    { key: "account", Shot: AccountShot },
    { key: "bucket", Shot: BucketShot },
    { key: "endpoint", Shot: EndpointShot },
    { key: "key", Shot: KeyShot },
    { key: "keys", Shot: KeysShot },
  ],
  example: {
    region: "eu-central-003",
    endpoint: `https://${ENDPOINT}`,
    bucket: BUCKET,
    keyId: KEY_ID,
    pathStyle: false,
  },
};
