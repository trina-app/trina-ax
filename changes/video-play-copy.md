- Videos sent in a conversation start much sooner on a slow connection. After a video is sent, the server makes a
  lighter copy for playing (H.264, at most 1920 px and 30 frames a second) and a cover picture, and the conversation
  plays that copy. **Download** still gives the original file as it was sent. The copy carries none of the video's
  metadata, such as the place it was recorded. Videos sent before this change, videos kept in a project's or team's
  folder, and servers without ffmpeg play the original as before.
