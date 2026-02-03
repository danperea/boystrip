const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('./database');

const app = express();
const PORT = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET || 'boystrip-secret-key-2026';

// Middleware
app.use(cors());
app.use(express.json());

// Auth middleware
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Access token required' });
  }

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) {
      return res.status(403).json({ error: 'Invalid or expired token' });
    }
    req.user = user;
    next();
  });
};

// ==================== AUTH ROUTES ====================

// Login
app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password required' });
  }

  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);

  if (!user) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const validPassword = bcrypt.compareSync(password, user.password);

  if (!validPassword) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const token = jwt.sign(
    { id: user.id, email: user.email, name: user.name },
    JWT_SECRET,
    { expiresIn: '7d' }
  );

  res.json({
    token,
    user: {
      id: user.id,
      email: user.email,
      name: user.name
    }
  });
});

// Get current user
app.get('/api/auth/me', authenticateToken, (req, res) => {
  const user = db.prepare('SELECT id, email, name, created_at FROM users WHERE id = ?').get(req.user.id);
  
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }

  res.json(user);
});

// ==================== TRIPS ROUTES ====================

// Get all trips for user
app.get('/api/trips', authenticateToken, (req, res) => {
  const trips = db.prepare(`
    SELECT t.*, u.name as creator_name,
      (SELECT COUNT(*) FROM participants WHERE trip_id = t.id) as participant_count
    FROM trips t
    JOIN users u ON t.created_by = u.id
    WHERE t.id IN (SELECT trip_id FROM participants WHERE user_id = ?)
    ORDER BY t.start_date DESC
  `).all(req.user.id);

  res.json(trips);
});

// Get single trip
app.get('/api/trips/:id', authenticateToken, (req, res) => {
  const trip = db.prepare(`
    SELECT t.*, u.name as creator_name
    FROM trips t
    JOIN users u ON t.created_by = u.id
    WHERE t.id = ?
  `).get(req.params.id);

  if (!trip) {
    return res.status(404).json({ error: 'Trip not found' });
  }

  // Check if user is participant
  const isParticipant = db.prepare('SELECT id FROM participants WHERE trip_id = ? AND user_id = ?').get(trip.id, req.user.id);

  if (!isParticipant) {
    return res.status(403).json({ error: 'Not a participant of this trip' });
  }

  res.json(trip);
});

// Create trip
app.post('/api/trips', authenticateToken, (req, res) => {
  const { name, destination, start_date, end_date, description } = req.body;

  if (!name || !destination || !start_date || !end_date) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  const result = db.prepare(`
    INSERT INTO trips (name, destination, start_date, end_date, description, created_by)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(name, destination, start_date, end_date, description || '', req.user.id);

  const tripId = result.lastInsertRowid;

  // Add creator as participant
  db.prepare('INSERT INTO participants (trip_id, user_id, role) VALUES (?, ?, ?)').run(tripId, req.user.id, 'organizer');

  const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(tripId);
  res.json(trip);
});

// Update trip
app.put('/api/trips/:id', authenticateToken, (req, res) => {
  const { name, destination, start_date, end_date, description } = req.body;
  const tripId = req.params.id;

  const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(tripId);

  if (!trip) {
    return res.status(404).json({ error: 'Trip not found' });
  }

  db.prepare(`
    UPDATE trips SET name = ?, destination = ?, start_date = ?, end_date = ?, description = ?
    WHERE id = ?
  `).run(
    name || trip.name,
    destination || trip.destination,
    start_date || trip.start_date,
    end_date || trip.end_date,
    description !== undefined ? description : trip.description,
    tripId
  );

  const updatedTrip = db.prepare('SELECT * FROM trips WHERE id = ?').get(tripId);
  res.json(updatedTrip);
});

// Delete trip
app.delete('/api/trips/:id', authenticateToken, (req, res) => {
  const tripId = req.params.id;

  const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(tripId);

  if (!trip) {
    return res.status(404).json({ error: 'Trip not found' });
  }

  // Only creator can delete
  if (trip.created_by !== req.user.id) {
    return res.status(403).json({ error: 'Only the trip creator can delete this trip' });
  }

  db.prepare('DELETE FROM trips WHERE id = ?').run(tripId);
  res.json({ message: 'Trip deleted successfully' });
});

// ==================== PARTICIPANTS ROUTES ====================

// Get participants for a trip
app.get('/api/trips/:tripId/participants', authenticateToken, (req, res) => {
  const tripId = req.params.tripId;

  const participants = db.prepare(`
    SELECT u.id, u.email, u.name, p.role, p.joined_at
    FROM participants p
    JOIN users u ON p.user_id = u.id
    WHERE p.trip_id = ?
    ORDER BY p.joined_at ASC
  `).all(tripId);

  res.json(participants);
});

// Add participant (by email invitation)
app.post('/api/trips/:tripId/participants', authenticateToken, (req, res) => {
  const tripId = req.params.tripId;
  const { email } = req.body;

  const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(tripId);

  if (!trip) {
    return res.status(404).json({ error: 'Trip not found' });
  }

  const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email);

  if (!user) {
    return res.status(404).json({ error: 'User not found. They must create an account first.' });
  }

  try {
    db.prepare('INSERT INTO participants (trip_id, user_id, role) VALUES (?, ?, ?)').run(tripId, user.id, 'member');
    res.json({ message: 'Participant added successfully' });
  } catch (err) {
    if (err.message.includes('UNIQUE constraint')) {
      return res.status(400).json({ error: 'User is already a participant' });
    }
    throw err;
  }
});

// Remove participant
app.delete('/api/trips/:tripId/participants/:userId', authenticateToken, (req, res) => {
  const { tripId, userId } = req.params;

  const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(tripId);

  if (!trip) {
    return res.status(404).json({ error: 'Trip not found' });
  }

  // Can't remove the creator
  if (parseInt(userId) === trip.created_by) {
    return res.status(400).json({ error: 'Cannot remove the trip creator' });
  }

  // Can't remove yourself if you're not the creator
  if (parseInt(userId) !== req.user.id && trip.created_by !== req.user.id) {
    return res.status(403).json({ error: 'Not authorized to remove this participant' });
  }

  db.prepare('DELETE FROM participants WHERE trip_id = ? AND user_id = ?').run(tripId, userId);
  res.json({ message: 'Participant removed successfully' });
});

// ==================== ITEMS ROUTES ====================

// Get items for a trip
app.get('/api/trips/:tripId/items', authenticateToken, (req, res) => {
  const tripId = req.params.tripId;

  const items = db.prepare(`
    SELECT i.*, u.name as claimed_by_name
    FROM items i
    LEFT JOIN users u ON i.claimed_by = u.id
    WHERE i.trip_id = ?
    ORDER BY i.category, i.name
  `).all(tripId);

  res.json(items);
});

// Add item
app.post('/api/trips/:tripId/items', authenticateToken, (req, res) => {
  const tripId = req.params.tripId;
  const { name, category, description, quantity } = req.body;

  if (!name || !category) {
    return res.status(400).json({ error: 'Name and category required' });
  }

  const result = db.prepare(`
    INSERT INTO items (trip_id, name, category, description, quantity)
    VALUES (?, ?, ?, ?, ?)
  `).run(tripId, name, category, description || '', quantity || 1);

  const item = db.prepare('SELECT * FROM items WHERE id = ?').get(result.lastInsertRowid);
  res.json(item);
});

// Update item
app.put('/api/trips/:tripId/items/:itemId', authenticateToken, (req, res) => {
  const { tripId, itemId } = req.params;
  const { name, category, description, quantity, claimed_by } = req.body;

  const item = db.prepare('SELECT * FROM items WHERE id = ?').get(itemId);

  if (!item) {
    return res.status(404).json({ error: 'Item not found' });
  }

  db.prepare(`
    UPDATE items SET name = ?, category = ?, description = ?, quantity = ?, claimed_by = ?
    WHERE id = ?
  `).run(
    name || item.name,
    category || item.category,
    description !== undefined ? description : item.description,
    quantity || item.quantity,
    claimed_by !== undefined ? claimed_by : item.claimed_by,
    itemId
  );

  const updatedItem = db.prepare(`
    SELECT i.*, u.name as claimed_by_name
    FROM items i
    LEFT JOIN users u ON i.claimed_by = u.id
    WHERE i.id = ?
  `).get(itemId);

  res.json(updatedItem);
});

// Claim/unclaim item
app.post('/api/trips/:tripId/items/:itemId/claim', authenticateToken, (req, res) => {
  const { itemId } = req.params;

  const item = db.prepare('SELECT * FROM items WHERE id = ?').get(itemId);

  if (!item) {
    return res.status(404).json({ error: 'Item not found' });
  }

  // Toggle claim
  const newClaimedBy = item.claimed_by === req.user.id ? null : req.user.id;

  db.prepare('UPDATE items SET claimed_by = ? WHERE id = ?').run(newClaimedBy, itemId);

  const updatedItem = db.prepare(`
    SELECT i.*, u.name as claimed_by_name
    FROM items i
    LEFT JOIN users u ON i.claimed_by = u.id
    WHERE i.id = ?
  `).get(itemId);

  res.json(updatedItem);
});

// Delete item
app.delete('/api/trips/:tripId/items/:itemId', authenticateToken, (req, res) => {
  const { itemId } = req.params;

  const item = db.prepare('SELECT * FROM items WHERE id = ?').get(itemId);

  if (!item) {
    return res.status(404).json({ error: 'Item not found' });
  }

  db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
  res.json({ message: 'Item deleted successfully' });
});

// ==================== ITINERARY ROUTES ====================

// Get itinerary for a trip
app.get('/api/trips/:tripId/itinerary', authenticateToken, (req, res) => {
  const tripId = req.params.tripId;

  const itinerary = db.prepare(`
    SELECT * FROM itinerary WHERE trip_id = ? ORDER BY day, time
  `).all(tripId);

  res.json(itinerary);
});

// Add itinerary item
app.post('/api/trips/:tripId/itinerary', authenticateToken, (req, res) => {
  const tripId = req.params.tripId;
  const { day, time, activity, location, notes } = req.body;

  if (!day || !activity) {
    return res.status(400).json({ error: 'Day and activity required' });
  }

  const result = db.prepare(`
    INSERT INTO itinerary (trip_id, day, time, activity, location, notes)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(tripId, day, time || '', activity, location || '', notes || '');

  const item = db.prepare('SELECT * FROM itinerary WHERE id = ?').get(result.lastInsertRowid);
  res.json(item);
});

// Update itinerary item
app.put('/api/trips/:tripId/itinerary/:itemId', authenticateToken, (req, res) => {
  const { tripId, itemId } = req.params;
  const { day, time, activity, location, notes } = req.body;

  const item = db.prepare('SELECT * FROM itinerary WHERE id = ?').get(itemId);

  if (!item) {
    return res.status(404).json({ error: 'Itinerary item not found' });
  }

  db.prepare(`
    UPDATE itinerary SET day = ?, time = ?, activity = ?, location = ?, notes = ?
    WHERE id = ?
  `).run(
    day || item.day,
    time || item.time,
    activity || item.activity,
    location || item.location,
    notes || item.notes,
    itemId
  );

  const updatedItem = db.prepare('SELECT * FROM itinerary WHERE id = ?').get(itemId);
  res.json(updatedItem);
});

// Delete itinerary item
app.delete('/api/trips/:tripId/itinerary/:itemId', authenticateToken, (req, res) => {
  const { itemId } = req.params;

  const item = db.prepare('SELECT * FROM itinerary WHERE id = ?').get(itemId);

  if (!item) {
    return res.status(404).json({ error: 'Itinerary item not found' });
  }

  db.prepare('DELETE FROM itinerary WHERE id = ?').run(itemId);
  res.json({ message: 'Itinerary item deleted successfully' });
});

// ==================== INVITATIONS ROUTES ====================

// Get invitations for a trip
app.get('/api/trips/:tripId/invitations', authenticateToken, (req, res) => {
  const tripId = req.params.tripId;

  const invitations = db.prepare(`
    SELECT i.*, u.name as invited_by_name
    FROM invitations i
    JOIN users u ON i.invited_by = u.id
    WHERE i.trip_id = ?
    ORDER BY i.created_at DESC
  `).all(tripId);

  res.json(invitations);
});

// Send invitation
app.post('/api/trips/:tripId/invitations', authenticateToken, (req, res) => {
  const tripId = req.params.tripId;
  const { email } = req.body;

  if (!email) {
    return res.status(400).json({ error: 'Email required' });
  }

  // Check for existing invitation
  const existing = db.prepare('SELECT id FROM invitations WHERE trip_id = ? AND email = ? AND status = ?').get(tripId, email, 'pending');

  if (existing) {
    return res.status(400).json({ error: 'Invitation already sent to this email' });
  }

  // Check if already a participant
  const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (user) {
    const alreadyParticipant = db.prepare('SELECT id FROM participants WHERE trip_id = ? AND user_id = ?').get(tripId, user.id);
    if (alreadyParticipant) {
      return res.status(400).json({ error: 'User is already a participant' });
    }
  }

  const result = db.prepare(`
    INSERT INTO invitations (trip_id, email, invited_by) VALUES (?, ?, ?)
  `).run(tripId, email, req.user.id);

  const invitation = db.prepare(`
    SELECT i.*, u.name as invited_by_name
    FROM invitations i
    JOIN users u ON i.invited_by = u.id
    WHERE i.id = ?
  `).get(result.lastInsertRowid);

  res.json(invitation);
});

// Update invitation status
app.put('/api/invitations/:id', authenticateToken, (req, res) => {
  const { id } = req.params;
  const { status } = req.body;

  if (!['accepted', 'declined', 'pending'].includes(status)) {
    return res.status(400).json({ error: 'Invalid status' });
  }

  const invitation = db.prepare('SELECT * FROM invitations WHERE id = ?').get(id);

  if (!invitation) {
    return res.status(404).json({ error: 'Invitation not found' });
  }

  db.prepare('UPDATE invitations SET status = ? WHERE id = ?').run(status, id);

  // If accepted, add as participant
  if (status === 'accepted') {
    const user = db.prepare('SELECT id FROM users WHERE email = ?').get(invitation.email);
    if (user) {
      db.prepare('INSERT OR IGNORE INTO participants (trip_id, user_id, role) VALUES (?, ?, ?)').run(invitation.trip_id, user.id, 'member');
    }
  }

  res.json({ message: 'Invitation updated' });
});

// Start server
app.listen(PORT, () => {
  console.log(`Backend server running on port ${PORT}`);
});
