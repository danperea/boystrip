const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const path = require('path');

const db = new Database(path.join(__dirname, 'boystrip.db'));

// Enable foreign keys
db.pragma('foreign_keys = ON');

// Create tables
db.exec(`
  -- Users table
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    name TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- Trips table
  CREATE TABLE IF NOT EXISTS trips (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    destination TEXT NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    description TEXT,
    created_by INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (created_by) REFERENCES users(id)
  );

  -- Participants table (trip members)
  CREATE TABLE IF NOT EXISTS participants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trip_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    role TEXT DEFAULT 'member',
    joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE(trip_id, user_id)
  );

  -- Items table (packing list)
  CREATE TABLE IF NOT EXISTS items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trip_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    description TEXT,
    quantity INTEGER DEFAULT 1,
    claimed_by INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE,
    FOREIGN KEY (claimed_by) REFERENCES users(id) ON DELETE SET NULL
  );

  -- Invitations table
  CREATE TABLE IF NOT EXISTS invitations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trip_id INTEGER NOT NULL,
    email TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    invited_by INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE,
    FOREIGN KEY (invited_by) REFERENCES users(id) ON DELETE CASCADE
  );

  -- Itinerary table
  CREATE TABLE IF NOT EXISTS itinerary (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trip_id INTEGER NOT NULL,
    day INTEGER NOT NULL,
    time TEXT,
    activity TEXT NOT NULL,
    location TEXT,
    notes TEXT,
    FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE
  );
`);

// Seed default users
const seedUsers = () => {
  const users = [
    { email: 'danperea@gmail.com', password: 'Password123', name: 'Dan Perea' },
    { email: 'dbellotti@gmail.com', password: 'Password123', name: 'Dan Bellotti' }
  ];

  const insertUser = db.prepare(`
    INSERT OR IGNORE INTO users (email, password, name) VALUES (?, ?, ?)
  `);

  const existingUser = db.prepare('SELECT id FROM users WHERE email = ?');

  users.forEach(user => {
    const exists = existingUser.get(user.email);
    if (!exists) {
      const hashedPassword = bcrypt.hashSync(user.password, 10);
      insertUser.run(user.email, hashedPassword, user.name);
      console.log(`Created user: ${user.email}`);
    }
  });
};

// Seed Big Sur trip data
const seedBigSurTrip = () => {
  const tripCheck = db.prepare('SELECT id FROM trips WHERE name = ?');
  const existingTrip = tripCheck.get('Big Sur Boys Trip');

  if (!existingTrip) {
    const insertTrip = db.prepare(`
      INSERT INTO trips (name, destination, start_date, end_date, description, created_by)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    const danUser = db.prepare('SELECT id FROM users WHERE email = ?').get('danperea@gmail.com');
    const tripId = insertTrip.run(
      'Big Sur Boys Trip',
      'Big Sur, California',
      '2026-02-14',
      '2026-02-16',
      '3-day weekend getaway to Big Sur with the boys. Hiking, camping, and good times!',
      danUser.id
    ).lastInsertRowid;

    console.log(`Created trip: Big Sur Boys Trip with ID ${tripId}`);

    // Add participants
    const insertParticipant = db.prepare(`
      INSERT INTO participants (trip_id, user_id, role) VALUES (?, ?, ?)
    `);

    const danUser2 = db.prepare('SELECT id FROM users WHERE email = ?').get('danperea@gmail.com');
    const bellottiUser = db.prepare('SELECT id FROM users WHERE email = ?').get('dbellotti@gmail.com');

    insertParticipant.run(tripId, danUser2.id, 'organizer');
    insertParticipant.run(tripId, bellottiUser.id, 'member');

    console.log('Added participants');

    // Seed packing items by category
    const items = [
      // Music Gear
      { name: 'Portable Speaker', category: 'Music Gear', quantity: 2 },
      { name: 'Guitar', category: 'Music Gear', quantity: 1 },
      { name: 'Bluetooth Microphone', category: 'Music Gear', quantity: 1 },
      { name: 'Music Playlist', category: 'Music Gear', quantity: 1 },
      { name: 'Aux Cable', category: 'Music Gear', quantity: 2 },
      
      // Food
      { name: 'Burgers', category: 'Food', quantity: 8 },
      { name: 'Hot Dogs', category: 'Food', quantity: 8 },
      { name: 'Bacon', category: 'Food', quantity: 1 },
      { name: 'Eggs', category: 'Food', quantity: 1 },
      { name: 'Coffee', category: 'Food', quantity: 1 },
      { name: 'Chips', category: 'Food', quantity: 3 },
      { name: 'Soda', category: 'Food', quantity: 2 },
      { name: 'Water', category: 'Food', quantity: 2 },
      { name: 'Beer', category: 'Food', quantity: 2 },
      { name: 'S\'mores Supplies', category: 'Food', quantity: 1 },
      
      // Drugs (Medicines/Party supplies)
      { name: 'Pain relievers', category: 'Drugs', quantity: 1 },
      { name: 'Antacids', category: 'Drugs', quantity: 1 },
      { name: 'Band-aids', category: 'Drugs', quantity: 1 },
      { name: 'Sunscreen', category: 'Drugs', quantity: 2 },
      { name: 'Weed', category: 'Drugs', quantity: 1 },
      { name: 'Coke', category: 'Drugs', quantity: 1 }
    ];

    const insertItem = db.prepare(`
      INSERT INTO items (trip_id, name, category, quantity) VALUES (?, ?, ?, ?)
    `);

    items.forEach(item => {
      insertItem.run(tripId, item.name, item.category, item.quantity);
    });

    console.log('Added packing items');

    // Seed 3-day itinerary
    const itinerary = [
      // Day 1 - Friday
      { day: 1, time: '4:00 PM', activity: 'Leave SF', location: 'Meet at Dan\'s place' },
      { day: 1, time: '6:00 PM', activity: 'Arrive at Big Sur', location: 'Check-in at campsite' },
      { day: 1, time: '7:00 PM', activity: 'Set up camp', location: 'Campsite' },
      { day: 1, time: '8:00 PM', activity: 'Dinner & Drinks', location: 'Campsite' },
      { day: 1, time: '10:00 PM', activity: 'Bonfire & Music', location: 'Fire pit' },
      
      // Day 2 - Saturday
      { day: 2, time: '8:00 AM', activity: 'Breakfast', location: 'Campsite' },
      { day: 2, time: '10:00 AM', activity: 'Hike to McWay Falls', location: 'Julia Pfeiffer Burns SP' },
      { day: 2, time: '1:00 PM', activity: 'Lunch', location: 'Big Sur Lodge' },
      { day: 2, time: '3:00 PM', activity: 'Explore & Beach time', location: 'Garrapata Beach' },
      { day: 2, time: '7:00 PM', activity: 'Fancy Dinner', location: 'Big Sur proper' },
      { day: 2, time: '10:00 PM', activity: 'Night cap', location: 'Campsite' },
      
      // Day 3 - Sunday
      { day: 3, time: '8:00 AM', activity: 'Sleep in / Light hike', location: 'Around campsite' },
      { day: 3, time: '11:00 AM', activity: 'Brunch', location: 'Pedestrian Bistro' },
      { day: 3, time: '1:00 PM', activity: 'Pack up', location: 'Campsite' },
      { day: 3, time: '3:00 PM', activity: 'Head home', location: 'Highway 1' }
    ];

    const insertItinerary = db.prepare(`
      INSERT INTO itinerary (trip_id, day, time, activity, location) VALUES (?, ?, ?, ?, ?)
    `);

    itinerary.forEach(item => {
      insertItinerary.run(tripId, item.day, item.time, item.activity, item.location);
    });

    console.log('Added itinerary');
  }
};

// Initialize database
seedUsers();
seedBigSurTrip();

module.exports = db;
