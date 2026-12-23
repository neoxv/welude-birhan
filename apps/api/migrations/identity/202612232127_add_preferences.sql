ALTER TABLE identity.account
  ADD COLUMN language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'am')),
  ADD COLUMN calendar text NOT NULL DEFAULT 'ethiopian'
    CHECK (calendar IN ('ethiopian', 'gregorian'));
