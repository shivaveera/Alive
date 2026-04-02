import { db } from "~/server/db";
import { listRunEvents } from "~/server/workbench/eventStreamService";

const encoder = new TextEncoder();

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: runId } = await params;
  const cursorId = request.headers.get("last-event-id");

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      let lastSeenId = cursorId;

      const write = (chunk: string) => {
        controller.enqueue(encoder.encode(chunk));
      };

      const flushEvents = async () => {
        const events = await getEvents(runId, lastSeenId);

        for (const event of events) {
          lastSeenId = event.id;
          write(`id: ${event.id}\n`);
          write(`event: ${event.type}\n`);
          write(`data: ${JSON.stringify(event)}\n\n`);
        }
      };

      await flushEvents();

      const interval = setInterval(async () => {
        if (closed) return;

        try {
          await flushEvents();
          write(`: keepalive ${Date.now()}\n\n`);
        } catch (error) {
          write(
            `event: run.error\ndata: ${JSON.stringify({
              message: (error as Error).message,
            })}\n\n`,
          );
        }
      }, 1000);

      request.signal.addEventListener("abort", () => {
        closed = true;
        clearInterval(interval);
        controller.close();
      });
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

async function getEvents(runId: string, lastSeenId: string | null) {
  return listRunEvents(db, runId, lastSeenId);
}
