ALTER TABLE devices
  ADD COLUMN connection_source ENUM('server','local_agent') NOT NULL DEFAULT 'server'
  AFTER site;
