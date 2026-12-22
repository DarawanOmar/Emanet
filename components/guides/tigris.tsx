import { Layers } from "lucide-react";
import {
  Btn,
  Card,
  Choice,
  Console,
  Crumbs,
  H1,
  H2,
  Input,
  KV,
  Label,
  Mark,
  Mono,
  Notice,
  Row,
  Shot,
  Side,
  Split,
  Text,
} from "./shot";
import type { GuideDef } from "./types";

/** Tigris (the "Other S3" guide): its sign-up page and console. */

const BUCKET = "emanet-backups-7f3a";
const KEY_ID = "tid_9fK2mQ7xR4vB8nL1sT6w";

function Logo() {
  return (
    <span className="flex items-center gap-1.5 text-[0.95rem] font-extrabold tracking-tight">
      <Layers aria-hidden className="size-4 text-[var(--s-brand)]" />
      tigris
    </span>
  );
}

const side = (active: "Buckets" | "Access keys") => [
  { label: <Logo /> },
  { label: "Buckets", active: active === "Buckets" },
  { label: "Access keys", active: active === "Access keys" },
  "IAM policies",
  { label: "Metrics", title: true },
  "Usage",
  "Metrics ↗",
];

function AccountShot({ label }: { label: string }) {
  return (
    <Shot url="auth.storage.tigrisdata.io/sign-up" brand="tg" label={label} site>
      <div className="flex flex-1 items-center justify-center p-4">
        <div className="flex w-full max-w-[18rem] flex-col gap-2.5">
          <Logo />
          <H2>Create your Tigris account</H2>
          <Mark n={1}>
            <div className="flex flex-col gap-2 p-1">
              <Btn kind="secondary">
                <span className="w-full text-center">Continue with Google</span>
              </Btn>
              <Btn kind="secondary">
                <span className="w-full text-center">Continue with GitHub</span>
              </Btn>
              <Text tone="small">or</Text>
              <Input label="Email" value="you@example.com" />
              <Input label="Password" value="x" password />
            </div>
          </Mark>
          <Mark n={2}>
            <span className="flex">
              <Btn>
                <span className="w-full text-center">Sign up</span>
              </Btn>
            </span>
          </Mark>
          <Text tone="small">Already have an account? Sign in</Text>
        </div>
      </div>
    </Shot>
  );
}

function BucketShot({ label }: { label: string }) {
  return (
    <Shot url="console.storage.dev/buckets/new" brand="tg" label={label}>
      <Console side={<Side items={side("Buckets")} />}>
        <Crumbs items={["Buckets", "Create bucket"]} />
        <H1>Create bucket</H1>
        <Row>
          <Btn>Start fresh</Btn>
          <Btn kind="secondary">Fork a bucket</Btn>
        </Row>
        <Card>
          <Mark n={1}>
            <div className="p-1">
              <Input label="Bucket name" value={BUCKET} hint="3–63 characters: lowercase letters, numbers, dots and hyphens." />
            </div>
          </Mark>
          <Mark n={2}>
            <div className="flex flex-col gap-1.5 p-1">
              <Choice box label="Enable snapshot" hint="Keep point-in-time versions of the bucket." />
              <Choice box label="Public" hint="Anyone with the link can read objects." />
            </div>
          </Mark>
          <Choice box label="Enable soft delete" />
          <Mark n={3}>
            <div className="flex flex-col gap-1.5 p-1">
              <Label>Advanced settings</Label>
              <KV
                items={[
                  ["Bucket locations", "Global"],
                  ["Storage tiers", "Standard"],
                ]}
              />
            </div>
          </Mark>
        </Card>
        <Split>
          <span />
          <Row>
            <Btn kind="secondary">Cancel</Btn>
            <Mark n={4} start>
              <Btn>Create bucket</Btn>
            </Mark>
          </Row>
        </Split>
      </Console>
    </Shot>
  );
}

function KeyShot({ label }: { label: string }) {
  return (
    <Shot url={`console.storage.dev/buckets/${BUCKET}`} brand="tg" label={label}>
      <Console side={<Side items={side("Buckets")} />}>
        <Notice>
          <b>Bucket created.</b> {BUCKET} is ready.
        </Notice>
        <H1>Set up an access key</H1>
        <Row>
          <Btn>New key</Btn>
          <Btn kind="secondary">Existing keys</Btn>
          <Btn kind="secondary">Existing admin enabled key</Btn>
        </Row>
        <Card>
          <Mark n={1}>
            <div className="flex flex-col gap-1.5 p-1">
              <Label>Type of key</Label>
              <Choice label="Read-only access key" />
              <Choice
                on
                label={<b>Read-write access key</b>}
                hint="Can read and write objects in this bucket, but cannot change its settings."
              />
              <Choice label="Editor access key" />
            </div>
          </Mark>
          <Mark n={2}>
            <div className="p-1">
              <Input label="Key name" value="emanet" />
            </div>
          </Mark>
        </Card>
        <Split>
          <span />
          <Mark n={3} start>
            <Btn>Create key</Btn>
          </Mark>
        </Split>
      </Console>
    </Shot>
  );
}

function KeysShot({ label }: { label: string }) {
  return (
    <Shot url="console.storage.dev/access-keys" brand="tg" label={label}>
      <Console side={<Side items={side("Access keys")} />}>
        <H1>Access key created</H1>
        <Notice tone="warn">Copy the secret now. It is not shown again.</Notice>
        <Card>
          <KV
            items={[
              [
                "Access key ID",
                <Mark key="id" n={1} inline>
                  <span>
                    <Mono>{KEY_ID}</Mono>
                  </span>
                </Mark>,
              ],
              [
                "Secret access key",
                <Mark key="s" n={2} inline>
                  <span>
                    <Mono>tsec_Wq3…Zk8pN1</Mono>
                  </span>
                </Mark>,
              ],
              [
                "Endpoint URL S3",
                <Mark key="e" n={3} inline>
                  <span>
                    <Mono>https://t3.storage.dev</Mono>
                  </span>
                </Mark>,
              ],
              ["Endpoint URL IAM", <Mono key="i">https://iam.storage.dev</Mono>],
              [
                "Region",
                <Mark key="r" n={4} inline>
                  <span>
                    <Mono>auto</Mono>
                  </span>
                </Mark>,
              ],
            ]}
          />
        </Card>
        <Split>
          <span />
          <Btn>Done</Btn>
        </Split>
      </Console>
    </Shot>
  );
}

export const otherGuide: GuideDef<"other"> = {
  provider: "OTHER",
  brand: "tg",
  signUpUrl: "https://console.storage.dev",
  steps: [
    { key: "account", Shot: AccountShot },
    { key: "bucket", Shot: BucketShot },
    { key: "key", Shot: KeyShot },
    { key: "keys", Shot: KeysShot },
  ],
  example: {
    region: "auto",
    endpoint: "https://t3.storage.dev",
    bucket: BUCKET,
    keyId: KEY_ID,
    pathStyle: false,
  },
};
