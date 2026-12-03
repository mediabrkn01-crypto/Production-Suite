-- Media work output count (2026-12-03).
-- One assigned work item can produce many outputs (e.g. a "Poster design" task delivered as 10
-- posters in one Drive folder). The employee can state how many outputs a delivery holds; Media
-- reports count outputs (work-output-count.js) instead of only assignments. Each earlier
-- delivery sent back for rework keeps its own count in assignments.history.
-- Additive; null = counted from the delivered files. The app saves without it until this runs.
alter table public.assignments add column if not exists output_count integer;
alter table public.assignments drop constraint if exists assignments_output_count_chk;
alter table public.assignments add constraint assignments_output_count_chk check (output_count is null or output_count between 1 and 999);
