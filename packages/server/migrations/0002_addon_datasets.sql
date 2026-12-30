-- A dataset that belongs to another one and holds its editors' tasks.
ALTER TABLE datasets ADD COLUMN addon_for TEXT;
