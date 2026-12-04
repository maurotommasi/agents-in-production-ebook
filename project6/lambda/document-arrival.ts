/**
 * document-arrival.ts
 *
 * Lambda handler for the event-driven edge of the prior authorization
 * platform. In production this function is deployed by the Terraform in
 * ../terraform/ and triggered by an S3 ObjectCreated event on the
 * raw-documents bucket. Its job is deliberately small:
 *
 *   1. Take the bucket and key from the event.
 *   2. Check the object is inside the raw tier and carries a case id in
 *      its key (raw/<caseId>/<filename>). Anything else is rejected and
 *      sent to the dead-letter queue by the runtime, not processed.
 *   3. Put a message on the intake queue (SQS) so the extraction workers
 *      on EKS pick the document up. The Lambda never extracts anything
 *      itself; it is a doorbell, not a worker.
 *   4. Return. The long case flow lives in Step Functions, started by the
 *      intake service, not here.
 *
 * Offline, the AWS clients are interfaces with console stand-ins, so the
 * handler logic can be unit tested without an account. The event shape is
 * the real S3 notification shape.
 */

interface S3EventRecord {
  eventName: string;
  s3: {
    bucket: { name: string };
    object: { key: string; size: number };
  };
}

interface S3Event {
  Records: S3EventRecord[];
}

interface QueueClient {
  send(queueUrl: string, body: string): Promise<void>;
}

interface HandlerDeps {
  queue: QueueClient;
  intakeQueueUrl: string;
  rawBucketPrefix: string; // expected bucket name pattern, e.g. "priorauth-raw-"
}

export function parseCaseId(key: string): string | null {
  // Keys are raw/<caseId>/<filename>. Anything that does not parse is not
  // a case document and must not enter the pipeline.
  const parts = decodeURIComponent(key).split("/");
  if (parts.length < 3 || parts[0] !== "raw") return null;
  if (!/^PA-\d+$/.test(parts[1])) return null;
  return parts[1];
}

export async function handler(event: S3Event, deps: HandlerDeps): Promise<{ accepted: number; rejected: number }> {
  let accepted = 0;
  let rejected = 0;
  for (const record of event.Records) {
    const bucket = record.s3.bucket.name;
    const key = record.s3.object.key;
    const caseId = parseCaseId(key);
    if (!bucket.startsWith(deps.rawBucketPrefix) || caseId === null) {
      // Rejected records are logged with bucket and key only. Keys are
      // system generated and carry no PHI; member data never goes in a key.
      console.log(JSON.stringify({ level: "warn", msg: "rejected object", bucket, key }));
      rejected += 1;
      continue;
    }
    await deps.queue.send(
      deps.intakeQueueUrl,
      JSON.stringify({
        caseId,
        bucket,
        key,
        sizeBytes: record.s3.object.size,
        receivedAt: new Date().toISOString(),
        source: "s3-event",
      }),
    );
    console.log(JSON.stringify({ level: "info", msg: "document queued for extraction", caseId, bucket }));
    accepted += 1;
  }
  return { accepted, rejected };
}

// Offline self-check: run `node document-arrival.ts` to see the handler
// accept a well-formed event and reject two malformed ones.
if (import.meta.url === `file://${process.argv[1]}`) {
  const sent: string[] = [];
  const demoDeps: HandlerDeps = {
    intakeQueueUrl: "https://sqs.us-east-1.amazonaws.com/000000000000/priorauth-intake",
    rawBucketPrefix: "priorauth-raw-",
    queue: {
      async send(_url: string, body: string) {
        sent.push(body);
      },
    },
  };
  const demoEvent: S3Event = {
    Records: [
      {
        eventName: "ObjectCreated:Put",
        s3: { bucket: { name: "priorauth-raw-prod" }, object: { key: "raw/PA-1001/fax-packet.pdf", size: 482113 } },
      },
      {
        eventName: "ObjectCreated:Put",
        s3: { bucket: { name: "priorauth-raw-prod" }, object: { key: "misc/readme.txt", size: 120 } },
      },
      {
        eventName: "ObjectCreated:Put",
        s3: { bucket: { name: "someone-elses-bucket" }, object: { key: "raw/PA-1002/x.pdf", size: 10 } },
      },
    ],
  };
  handler(demoEvent, demoDeps).then((r) => {
    console.log(`accepted=${r.accepted} rejected=${r.rejected} queuedMessages=${sent.length}`);
  });
}
