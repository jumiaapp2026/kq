require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');

const app = express();
const isProduction = process.env.NODE_ENV === 'production';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: isProduction ? { rejectUnauthorized: false } : false,
});

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

function normalizeTripType(value) {
  const raw = String(value || 'round-trip').trim().toLowerCase();
  if (raw === 'one-way' || raw === 'one way' || raw === 'oneway') {
    return 'one-way';
  }
  return 'round-trip';
}

// Health check for Render
app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok' });
  } catch (err) {
    res.status(500).json({ status: 'error', message: 'Database unreachable' });
  }
});

// Airport autocomplete
app.get('/en/api/v1/airports', async (req, res) => {
  const q = (req.query.q || '').trim();
  const { rows } = await pool.query(
    `SELECT iata_code, name, city, country
     FROM airports
     WHERE iata_code ILIKE $1 OR city ILIKE $1 OR name ILIKE $1
     LIMIT 10`,
    [`%${q}%`]
  );
  res.json(rows);
});

// Flight search wired to your HTML form action (supports one-way and round-trip)
app.post('/en/api/v1/bookings/flights/book', async (req, res) => {
  const lang = req.query.lang || 'en';
  const {
    tripType = 'round-trip',
    airportFrom,
    airportTo,
    departDate,
    returnDate,
    passengers = 1,
  } = req.body;

  if (!airportFrom || !airportTo) {
    return res.status(400).json({ error: 'airportFrom and airportTo are required.' });
  }

  const normalizedType = normalizeTripType(tripType);
  const isRoundTrip = normalizedType === 'round-trip';

  if (isRoundTrip && departDate && returnDate && returnDate < departDate) {
    return res.status(400).json({ error: 'returnDate cannot be earlier than departDate.' });
  }

  try {
    const pax = Math.max(1, Number(passengers) || 1);
    const origin = String(airportFrom).toUpperCase();
    const destination = String(airportTo).toUpperCase();

    const outboundParams = [origin, destination, pax];
    let dateFilter = '';
    if (departDate) {
      outboundParams.push(departDate);
      dateFilter = 'AND DATE(depart_time) = $4';
    }

    const outbound = await pool.query(
      `SELECT id, flight_number, origin, destination, depart_time, arrive_time, price_usd, seats_available
       FROM flights
       WHERE origin = $1 AND destination = $2 AND seats_available >= $3 ${dateFilter}
       ORDER BY depart_time ASC`,
      outboundParams
    );

    let returnFlights = [];
    if (isRoundTrip) {
      const returnParams = [destination, origin, pax];
      let retDateFilter = '';
      if (returnDate) {
        returnParams.push(returnDate);
        retDateFilter = 'AND DATE(depart_time) >= $4';
      }

      const ret = await pool.query(
        `SELECT id, flight_number, origin, destination, depart_time, arrive_time, price_usd, seats_available
         FROM flights
         WHERE origin = $1 AND destination = $2 AND seats_available >= $3 ${retDateFilter}
         ORDER BY depart_time ASC`,
        returnParams
      );
      returnFlights = ret.rows;
    }

    res.json({
      lang,
      tripType: normalizedType,
      outbound: outbound.rows,
      returnFlights,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Flight search failed.' });
  }
});

// Atomic booking confirmation (deadlock-safe for round-trip flights)
app.post('/en/api/v1/bookings/confirm', async (req, res) => {
  const { tripType, outboundFlightId, returnFlightId, passengers = 1, passengerEmail } = req.body;
  const pax = Math.max(1, Number(passengers) || 1);
  const normalizedType = normalizeTripType(tripType);
  const isRoundTrip = normalizedType === 'round-trip';

  if (!outboundFlightId) {
    return res.status(400).json({ error: 'outboundFlightId is required.' });
  }
  if (isRoundTrip && !returnFlightId) {
    return res.status(400).json({ error: 'returnFlightId is required for a round-trip booking.' });
  }
  if (returnFlightId && Number(returnFlightId) === Number(outboundFlightId)) {
    return res.status(400).json({ error: 'Outbound and return flights must be different.' });
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const flightIds = returnFlightId
      ? [Number(outboundFlightId), Number(returnFlightId)].sort((a, b) => a - b)
      : [Number(outboundFlightId)];

    const locked = await client.query(
      `SELECT id, price_usd, seats_available
       FROM flights
       WHERE id = ANY($1::int[])
       ORDER BY id ASC
       FOR UPDATE`,
      [flightIds]
    );

    const flightMap = new Map(locked.rows.map((r) => [r.id, r]));
    const outFlight = flightMap.get(Number(outboundFlightId));
    const retFlight = returnFlightId ? flightMap.get(Number(returnFlightId)) : null;

    if (!outFlight || outFlight.seats_available < pax) {
      throw new Error('OUTBOUND_UNAVAILABLE');
    }
    if (isRoundTrip && (!retFlight || retFlight.seats_available < pax)) {
      throw new Error('RETURN_UNAVAILABLE');
    }

    await client.query(
      `UPDATE flights SET seats_available = seats_available - $1 WHERE id = $2`,
      [pax, outboundFlightId]
    );
    let total = Number(outFlight.price_usd) * pax;

    if (retFlight) {
      await client.query(
        `UPDATE flights SET seats_available = seats_available - $1 WHERE id = $2`,
        [pax, returnFlightId]
      );
      total += Number(retFlight.price_usd) * pax;
    }

    const pnr = crypto.randomBytes(3).toString('hex').toUpperCase();
    const booking = await client.query(
      `INSERT INTO bookings (pnr, trip_type, outbound_flight_id, return_flight_id, passenger_email, passengers, total_price_usd, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'CONFIRMED')
       RETURNING *`,
      [pnr, normalizedType, outboundFlightId, returnFlightId || null, passengerEmail || null, pax, total]
    );

    await client.query('COMMIT');
    res.status(201).json(booking.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.message === 'OUTBOUND_UNAVAILABLE' || err.message === 'RETURN_UNAVAILABLE') {
      return res.status(409).json({ error: 'Selected flight no longer has enough seats.' });
    }
    console.error(err);
    res.status(500).json({ error: 'Booking confirmation failed.' });
  } finally {
    client.release();
  }
});

async function initDatabase() {
  const schemaSql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await pool.query(schemaSql);

  const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM flights');
  if (rows[0].count === 0) {
    const seedSql = fs.readFileSync(path.join(__dirname, 'seed.sql'), 'utf8');
    await pool.query(seedSql);
  }
}

const port = process.env.PORT || 3000;
initDatabase()
  .then(() => {
    app.listen(port, () => {
      console.log(`Airline backend running on port ${port}`);
    });
  })
  .catch((err) => {
    console.error('Database initialization failed:', err);
    process.exit(1);
  });
