/**
 * Creates the local development bucket in the SeaweedFS container
 * (`pnpm dev:services`). Run once: `pnpm dev:bucket`.
 */
import { CreateBucketCommand, HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";

const endpoint = process.env.DEV_S3_ENDPOINT ?? "http://localhost:8333";
const bucket = process.env.DEV_S3_BUCKET ?? "emanet-backups";

const s3 = new S3Client({
  endpoint,
  region: "us-east-1",
  forcePathStyle: true,
  credentials: {
    accessKeyId: process.env.DEV_S3_ACCESS_KEY ?? "emanet-dev",
    secretAccessKey: process.env.DEV_S3_SECRET_KEY ?? "emanet-dev-secret-key",
  },
});

async function main() {
  try {
    await s3.send(new HeadBucketCommand({ Bucket: bucket }));
    console.log(`Bucket "${bucket}" already exists at ${endpoint}.`);
  } catch {
    await s3.send(new CreateBucketCommand({ Bucket: bucket }));
    console.log(`Created bucket "${bucket}" at ${endpoint}.`);
  }
}

main().catch((error) => {
  console.error("Could not create the bucket. Is `pnpm dev:services` running?");
  console.error(error);
  process.exit(1);
});
