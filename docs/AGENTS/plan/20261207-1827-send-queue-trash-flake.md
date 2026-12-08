# Flaky send-queue trash test

Version impact: patch (test only, no product change).

Failure: release run 47856977986, `server send queue > the chat in the trash takes the waiting messages with it`.
The DB check passed; the check of the last `chat.queue` websocket frame still saw the old items.

Cause: a test race. `dropChat` deletes the rows and publishes the empty queue synchronously, so the product is right.
But the deleteChat answer comes over HTTP and the event over the websocket: two sockets, no order. The test read the
frames right after the HTTP answer.

Fix: wait (up to 5 s) for the empty-queue frame before asserting. Check: run the test 30 times.
