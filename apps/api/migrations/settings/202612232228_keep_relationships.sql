-- Rules depend on these: who is responsible for a child, and which relationships go both ways.
UPDATE settings.list_item SET fixed = true, retired = false
  WHERE list = 'relationships' AND code IN ('guardian', 'parent', 'spouse', 'sibling');
