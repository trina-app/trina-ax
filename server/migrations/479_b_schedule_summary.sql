-- min_compatible_reader: 1
-- A scheduled task's one-line summary for the person (QA 12-04 NEW-A-5): what each run does, in plain words and in the
-- person's app language, written by the AI with the task (tools/schedules.ts schedule_create `summary`). The list and
-- the task's page show it in place of the AI's instruction; NULL (older tasks, an edited instruction): the instruction.
ALTER TABLE schedules ADD COLUMN summary TEXT;
