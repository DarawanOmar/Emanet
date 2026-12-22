import {
  A,
  Btn,
  Card,
  Choice,
  Console,
  Crumbs,
  Faint,
  H1,
  H2,
  Head,
  HeadItem,
  Input,
  KV,
  Label,
  Mark,
  Mono,
  Notice,
  Row,
  Shot,
  Side,
  SignUp,
  Split,
  Table,
  Text,
} from "./shot";
import { PolicyBlock } from "./policy-block";
import type { GuideDef } from "./types";

/** Amazon S3: the AWS sign-up, the S3 console and IAM (Cloudscape look). */

const BUCKET = "emanet-backups-7f3a";
const IAM = "us-east-1.console.aws.amazon.com/iam/home";

function Logo() {
  return <span className="border-b-2 border-[var(--s-brand)] pb-px leading-none">aws</span>;
}

function AwsHead({ region, markRegion }: { region: string; markRegion?: number }) {
  const label = `${region} ▾`;
  return (
    <Head logo={<Logo />} search="Search   [Alt+S]">
      <HeadItem hideNarrow={!markRegion}>
        {markRegion ? (
          <Mark n={markRegion} inline>
            <span>{label}</span>
          </Mark>
        ) : (
          label
        )}
      </HeadItem>
      <HeadItem hideNarrow>my-account ▾</HeadItem>
    </Head>
  );
}

const S3_SIDE = [
  { label: "Amazon S3", title: true },
  { label: "General purpose buckets", active: true },
  "Directory buckets",
  "Table buckets",
  "Vector buckets",
  "Access Grants",
  "Access Points",
  "Batch Operations",
  "Storage Lens",
];

const iamSide = (active: "Policies" | "Users") => [
  { label: "Identity and Access Management (IAM)", title: true },
  "Dashboard",
  { label: "Access management", title: true },
  "User groups",
  { label: "Users", active: active === "Users" },
  "Roles",
  { label: "Policies", active: active === "Policies" },
  "Identity providers",
  "Account settings",
];

function AccountShot({ label }: { label: string }) {
  return (
    <Shot url="signin.aws.amazon.com/signup?request_type=register" brand="aws" label={label} site>
      <Head logo={<Logo />} />
      <SignUp
        pitch={
          <>
            <strong>Explore Free Tier products with a new AWS account.</strong>
            <Text tone="muted">To learn more, visit aws.amazon.com/free.</Text>
            <Faint widths={["90%", "70%", "80%"]} />
          </>
        }
      >
        <H2>Sign up for AWS</H2>
        <Mark n={1}>
          <div className="flex flex-col gap-2 p-1">
            <Input label="Root user email address" value="you@example.com" hint="Used for account recovery and some administrative functions" />
            <Input label="AWS account name" value="emanet-backups" hint="Choose a name for your account. You can change this name in your account settings after you sign up." />
          </div>
        </Mark>
        <Mark n={2}>
          <span className="flex">
            <Btn>
              <span className="w-full text-center">Verify email address</span>
            </Btn>
          </span>
        </Mark>
        <Text tone="small">OR</Text>
        <A>Sign in to an existing AWS account</A>
      </SignUp>
    </Shot>
  );
}

function PlanShot({ label }: { label: string }) {
  return (
    <Shot url="signin.aws.amazon.com/signup?request_type=register#/plan" brand="aws" label={label} site>
      <Head logo={<Logo />} />
      <div className="flex flex-col gap-3 p-4">
        <H1>Choose your account plan</H1>
        <Text tone="muted">Both plans include $100 in AWS credits at sign-up and up to $100 more as you explore.</Text>
        <div className="grid grid-cols-1 gap-3 @md:grid-cols-2">
          <Mark n={1}>
            <Card>
              <Choice on label={<b>Free plan</b>} />
              <Text tone="muted">Explore AWS at no cost. No charges until you upgrade.</Text>
              <KV
                items={[
                  ["Duration", "6 months or until credits run out"],
                  ["Services", "Most services, incl. Amazon S3"],
                ]}
              />
            </Card>
          </Mark>
          <Card>
            <Choice label={<b>Paid plan</b>} />
            <Text tone="muted">Full access to all services. Pay for what you use beyond credits.</Text>
            <Faint widths={["85%", "60%"]} />
          </Card>
        </div>
        <Split>
          <span />
          <Mark n={2} start>
            <Btn>Continue (step 2 of 5)</Btn>
          </Mark>
        </Split>
      </div>
    </Shot>
  );
}

function BucketShot({ label }: { label: string }) {
  return (
    <Shot url="eu-central-1.console.aws.amazon.com/s3/bucket/create?region=eu-central-1" brand="aws" label={label}>
      <Console head={<AwsHead region="Europe (Frankfurt)" markRegion={1} />} side={<Side items={S3_SIDE} />}>
        <Crumbs items={["Amazon S3", "Buckets", "Create bucket"]} />
        <H1>Create bucket</H1>
        <Card>
          <H2>General configuration</H2>
          <KV items={[["AWS Region", "Europe (Frankfurt) eu-central-1"]]} />
          <Label>Bucket type</Label>
          <Row>
            <Choice on label="General purpose" />
            <Choice label="Directory" />
          </Row>
          <Mark n={2}>
            <div className="p-1">
              <Input
                label="Bucket name"
                value={BUCKET}
                hint="Bucket names must be 3 to 63 characters and unique within the global namespace."
              />
            </div>
          </Mark>
        </Card>
        <Mark n={3}>
          <Card>
            <H2>Block Public Access settings for this bucket</H2>
            <Choice box on label={<b>Block all public access</b>} hint="Turning this setting on is the same as turning on all four settings below." />
            <H2>Bucket Versioning</H2>
            <Row>
              <Choice on label="Disable" />
              <Choice label="Enable" />
            </Row>
          </Card>
        </Mark>
        <Split>
          <Text tone="small">Default encryption: SSE-S3</Text>
          <Row>
            <Btn kind="link">Cancel</Btn>
            <Mark n={4} start>
              <Btn>Create bucket</Btn>
            </Mark>
          </Row>
        </Split>
      </Console>
    </Shot>
  );
}

const POLICY_LINES = [
  "{",
  '  "Version": "2012-10-17",',
  '  "Statement": [',
  '    { "Sid": "Bucket", "Effect": "Allow",',
  '      "Action": "s3:ListBucket",',
  `      "Resource": "arn:aws:s3:::${BUCKET}" },`,
  '    { "Sid": "Objects", "Effect": "Allow",',
  '      "Action": [ "s3:PutObject", "s3:GetObject", … ],',
  `      "Resource": "arn:aws:s3:::${BUCKET}/*" }`,
  "  ]",
  "}",
];

function PolicyShot({ label }: { label: string }) {
  return (
    <Shot url={`${IAM}#/policies/create`} brand="aws" label={label}>
      <Console head={<AwsHead region="Global" />} side={<Side items={iamSide("Policies")} />}>
        <Crumbs items={["IAM", "Policies", "Create policy"]} />
        <H1>Specify permissions</H1>
        <Card>
          <Split>
            <H2>Policy editor</H2>
            <Row>
              <Btn kind="secondary">Visual</Btn>
              <Mark n={2} inline>
                <Btn>JSON</Btn>
              </Mark>
            </Row>
          </Split>
          <Mark n={3}>
            <div className="overflow-hidden rounded-md border border-[var(--s-line)] bg-[var(--s-bg)] p-2">
              {POLICY_LINES.map((line, i) => (
                <div key={i} className="flex gap-3">
                  <span className="w-4 shrink-0 text-right text-[var(--s-ink-3)]">
                    <Mono>{i + 1}</Mono>
                  </span>
                  <span className="whitespace-pre">
                    <Mono>{line}</Mono>
                  </span>
                </div>
              ))}
            </div>
          </Mark>
        </Card>
        <Split>
          <span />
          <Row>
            <Btn kind="link">Cancel</Btn>
            <Mark n={4} start>
              <Btn>Next</Btn>
            </Mark>
          </Row>
        </Split>
      </Console>
    </Shot>
  );
}

function UserShot({ label }: { label: string }) {
  return (
    <Shot url={`${IAM}#/users/create`} brand="aws" label={label}>
      <Console head={<AwsHead region="Global" />} side={<Side items={iamSide("Users")} />}>
        <Crumbs items={["IAM", "Users", "Create user"]} />
        <H1>Set permissions</H1>
        <Card>
          <H2>Permissions options</H2>
          <div className="grid grid-cols-1 gap-2 @md:grid-cols-3">
            <Card>
              <Choice label="Add user to group" />
            </Card>
            <Card>
              <Choice label="Copy permissions" />
            </Card>
            <Mark n={2}>
              <Card>
                <Choice on label="Attach policies directly" />
              </Card>
            </Mark>
          </div>
        </Card>
        <Card>
          <H2>Permissions policies (1/1395)</H2>
          <Input value="Emanet" />
          <Mark n={3}>
            <Table
              head={["", "Policy name", "Type"]}
              rows={[[<Choice key="c" box on label="" />, <A key="n">EmanetBackups</A>, "Customer managed"]]}
            />
          </Mark>
        </Card>
        <Split>
          <span />
          <Row>
            <Btn kind="link">Cancel</Btn>
            <Btn kind="secondary">Previous</Btn>
            <Mark n={4} start>
              <Btn>Next</Btn>
            </Mark>
          </Row>
        </Split>
      </Console>
    </Shot>
  );
}

function AccessKeyShot({ label }: { label: string }) {
  return (
    <Shot url={`${IAM}#/users/details/emanet/create-access-key`} brand="aws" label={label}>
      <Console head={<AwsHead region="Global" />} side={<Side items={iamSide("Users")} />}>
        <Crumbs items={["IAM", "Users", "emanet", "Create access key"]} />
        <H1>Access key best practices &amp; alternatives</H1>
        <Card>
          <H2>Use case</H2>
          <Choice label="Command Line Interface (CLI)" />
          <Choice label="Local code" />
          <Choice label="Application running on an AWS compute service" />
          <Choice label="Third-party service" />
          <Choice label="Application running outside AWS" />
          <Mark n={2}>
            <span className="block p-1">
              <Choice on label={<b>Other</b>} hint="Your use case is not listed here." />
            </span>
          </Mark>
        </Card>
        <Split>
          <span />
          <Row>
            <Btn kind="link">Cancel</Btn>
            <Mark n={3} start>
              <Btn>Next</Btn>
            </Mark>
          </Row>
        </Split>
      </Console>
    </Shot>
  );
}

function KeysShot({ label }: { label: string }) {
  return (
    <Shot url={`${IAM}#/users/details/emanet/create-access-key`} brand="aws" label={label}>
      <Console head={<AwsHead region="Global" />} side={<Side items={iamSide("Users")} />}>
        <Crumbs items={["IAM", "Users", "emanet", "Create access key"]} />
        <H1>Retrieve access keys</H1>
        <Notice>
          <b>Access key created</b>
          <br />
          This is the only time that the secret access key can be viewed or downloaded. You cannot recover it later.
          However, you can create a new access key any time.
        </Notice>
        <Card>
          <H2>Access key</H2>
          <Table
            head={["Access key", "Secret access key"]}
            rows={[
              [
                <Mark key="k" n={1} inline>
                  <span>
                    <Mono>AKIAIOSFODNN7EXAMPLE</Mono>
                  </span>
                </Mark>,
                <Mark key="s" n={2} inline>
                  <span>
                    <Mono>wJalrXUtnFEMI/K7MDENG/bPxRfiCY…</Mono> <A>Hide</A>
                  </span>
                </Mark>,
              ],
            ]}
          />
        </Card>
        <Split>
          <span />
          <Row>
            <Mark n={3} inline start>
              <Btn kind="secondary">Download .csv file</Btn>
            </Mark>
            <Btn>Done</Btn>
          </Row>
        </Split>
      </Console>
    </Shot>
  );
}

export const s3Guide: GuideDef<"s3"> = {
  provider: "S3",
  brand: "aws",
  signUpUrl: "https://signin.aws.amazon.com/signup?request_type=register",
  steps: [
    { key: "account", Shot: AccountShot },
    { key: "plan", Shot: PlanShot },
    { key: "bucket", Shot: BucketShot },
    {
      key: "policy",
      Shot: PolicyShot,
      extra: (g) => <PolicyBlock label={g.providers.s3.policyBucket} hint={g.providers.s3.policyHint} />,
    },
    { key: "user", Shot: UserShot },
    { key: "accessKey", Shot: AccessKeyShot },
    { key: "keys", Shot: KeysShot },
  ],
  example: {
    region: "eu-central-1",
    endpoint: "https://s3.eu-central-1.amazonaws.com",
    bucket: BUCKET,
    keyId: "AKIAIOSFODNN7EXAMPLE",
    pathStyle: false,
  },
};
