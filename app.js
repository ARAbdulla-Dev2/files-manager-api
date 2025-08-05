const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const dotenv = require('dotenv');

dotenv.config();

const app = express();

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.API_KEY;

app.use(express.json());

const HOSTED_DIR = './HOSTED';
const DB_FILE = './files_db.json';

if (!fs.existsSync(HOSTED_DIR)) {
    fs.mkdirSync(HOSTED_DIR, { recursive: true });
    console.log(`Created directory: ${HOSTED_DIR}`);
}

let filesDB = [];
if (fs.existsSync(DB_FILE)) {
    try {
        const fileContent = fs.readFileSync(DB_FILE, 'utf8');
        const parsedData = JSON.parse(fileContent);

        // Ensure parsedData is an array. If not, initialize filesDB as an empty array.
        if (Array.isArray(parsedData)) {
            filesDB = parsedData;
            console.log(`Loaded database from: ${DB_FILE}`);
        } else {
            console.warn(`Database file ${DB_FILE} contains non-array data. Initializing with empty DB.`);
            filesDB = [];
            // Optionally, overwrite the corrupted file with an empty array
            fs.writeFileSync(DB_FILE, JSON.stringify([], null, 2));
        }
    } catch (error) {
        console.error('Error reading or parsing database file, starting with empty DB:', error.message);
        filesDB = [];
    }
} else {
    fs.writeFileSync(DB_FILE, JSON.stringify([], null, 2));
    console.log(`Created new database file: ${DB_FILE}`);
}

const validateApiKey = (req, res, next) => {
    const apiKey = req.headers['x-api-key'] || req.query.apikey;

    if (!API_KEY) {
        console.error('API_KEY is not set in environment variables. All API key validations will fail.');
        return res.status(500).json({
            error: 'Server configuration error',
            message: 'API_KEY is not configured on the server.'
        });
    }

    if (!apiKey || apiKey !== API_KEY) {
        return res.status(401).json({
            error: 'Unauthorized',
            message: 'Valid API key required'
        });
    }

    next();
};

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, HOSTED_DIR);
    },
    filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + crypto.randomUUID();
        const ext = path.extname(file.originalname);
        const baseName = path.basename(file.originalname, ext);
        cb(null, `${baseName}-${uniqueSuffix}${ext}`);
    }
});

const upload = multer({
    storage: storage,
    limits: {
        fileSize: 50 * 1024 * 1024, // 50MB
    },
    fileFilter: (req, file, cb) => {
        cb(null, true);
    }
});

const saveDatabase = () => {
    try {
        fs.writeFileSync(DB_FILE, JSON.stringify(filesDB, null, 2));
        console.log('Database saved successfully.');
    } catch (error) {
        console.error('Error saving database:', error.message);
    }
};

const addFileToDatabase = (file) => {
    const fileInfo = {
        id: crypto.randomUUID(),
        originalName: file.originalname,
        fileName: file.filename,
        size: file.size,
        mimeType: file.mimetype,
        uploadedAt: new Date().toISOString(),
        path: path.join(HOSTED_DIR, file.filename)
    };

    filesDB.push(fileInfo);
    saveDatabase();
    return fileInfo;
};

const removeFileFromDatabase = (fileName) => {
    const index = filesDB.findIndex(file => file.fileName === fileName);
    if (index !== -1) {
        const removedFile = filesDB.splice(index, 1)[0];
        saveDatabase();
        return removedFile;
    }
    return null;
};

app.post('/api/upload', validateApiKey, upload.single('file'), (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({
                error: 'No file uploaded',
                message: 'Please select a file to upload.'
            });
        }

        const fileInfo = addFileToDatabase(req.file);

        res.status(201).json({
            message: 'File uploaded successfully',
            file: {
                id: fileInfo.id,
                originalName: fileInfo.originalName,
                fileName: fileInfo.fileName,
                size: fileInfo.size,
                mimeType: fileInfo.mimeType,
                uploadedAt: fileInfo.uploadedAt,
                downloadUrl: `/api/files/${fileInfo.fileName}`
            }
        });
    } catch (error) {
        console.error('Upload error:', error);
        res.status(500).json({
            error: 'Upload failed',
            message: error.message
        });
    }
});

app.post('/api/upload-multiple', validateApiKey, upload.array('files', 10), (req, res) => {
    try {
        if (!req.files || req.files.length === 0) {
            return res.status(400).json({
                error: 'No files uploaded',
                message: 'Please select files to upload.'
            });
        }

        const uploadedFiles = req.files.map(file => {
            const fileInfo = addFileToDatabase(file);
            return {
                id: fileInfo.id,
                originalName: fileInfo.originalName,
                fileName: fileInfo.fileName,
                size: fileInfo.size,
                mimeType: fileInfo.mimeType,
                uploadedAt: fileInfo.uploadedAt,
                downloadUrl: `/api/files/${fileInfo.fileName}`
            };
        });

        res.status(201).json({
            message: `${uploadedFiles.length} files uploaded successfully`,
            files: uploadedFiles
        });
    } catch (error) {
        console.error('Upload multiple error:', error);
        res.status(500).json({
            error: 'Upload failed',
            message: error.message
        });
    }
});

app.get('/api/files/:filename', validateApiKey, (req, res) => {
    try {
        const fileName = req.params.filename;
        const filePath = path.join(HOSTED_DIR, fileName);

        const fileInfo = filesDB.find(file => file.fileName === fileName);
        if (!fileInfo) {
            return res.status(404).json({
                error: 'File not found',
                message: 'File record not found in database.'
            });
        }

        if (!fs.existsSync(filePath)) {
            console.warn(`File "${fileName}" found in DB but not on disk. Removing from DB.`);
            removeFileFromDatabase(fileName);
            return res.status(404).json({
                error: 'File not found',
                message: 'File not found on disk (record removed from database).'
            });
        }

        res.setHeader('Content-Disposition', `attachment; filename="${fileInfo.originalName}"`);
        res.setHeader('Content-Type', fileInfo.mimeType);

        res.sendFile(path.resolve(filePath));
    } catch (error) {
        console.error('Download error:', error);
        res.status(500).json({
            error: 'Download failed',
            message: error.message
        });
    }
});

app.get('/api/files', validateApiKey, (req, res) => {
    try {
        const filesList = filesDB.map(file => ({
            id: file.id,
            originalName: file.originalName,
            fileName: file.fileName,
            size: file.size,
            mimeType: file.mimeType,
            uploadedAt: file.uploadedAt,
            downloadUrl: `/api/files/${file.fileName}`
        }));

        res.json({
            message: 'Files retrieved successfully',
            count: filesList.length,
            files: filesList
        });
    } catch (error) {
        console.error('List files error:', error);
        res.status(500).json({
            error: 'Failed to retrieve files',
            message: error.message
        });
    }
});

app.delete('/api/files/:filename', validateApiKey, (req, res) => {
    try {
        const fileName = req.params.filename;
        const filePath = path.join(HOSTED_DIR, fileName);

        const fileInfo = filesDB.find(file => file.fileName === fileName);
        if (!fileInfo) {
            return res.status(404).json({
                error: 'File not found',
                message: 'File record not found in database.'
            });
        }

        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
            console.log(`Deleted file from disk: ${filePath}`);
        } else {
            console.warn(`File "${fileName}" not found on disk, but found in DB.`);
        }

        const removedFile = removeFileFromDatabase(fileName);

        res.json({
            message: 'File deleted successfully',
            deletedFile: {
                originalName: removedFile.originalName,
                fileName: removedFile.fileName,
                size: removedFile.size
            }
        });
    } catch (error) {
        console.error('Delete error:', error);
        res.status(500).json({
            error: 'Delete failed',
            message: error.message
        });
    }
});

app.get('/api/info/:filename', validateApiKey, (req, res) => {
    try {
        const fileName = req.params.filename;
        const fileInfo = filesDB.find(file => file.fileName === fileName);

        if (!fileInfo) {
            return res.status(404).json({
                error: 'File not found',
                message: 'File record not found in database.'
            });
        }

        res.json({
            message: 'File info retrieved successfully',
            file: {
                id: fileInfo.id,
                originalName: fileInfo.originalName,
                fileName: fileInfo.fileName,
                size: fileInfo.size,
                mimeType: fileInfo.mimeType,
                uploadedAt: fileInfo.uploadedAt,
                downloadUrl: `/api/files/${fileInfo.fileName}`
            }
        });
    } catch (error) {
        console.error('File info error:', error);
        res.status(500).json({
            error: 'Failed to retrieve file info',
            message: error.message
        });
    }
});

app.get('/api/health', (req, res) => {
    res.json({
        status: 'OK',
        message: 'File upload API is running',
        timestamp: new Date().toISOString(),
        filesCount: filesDB.length
    });
});

app.use((error, req, res, next) => {
    if (error instanceof multer.MulterError) {
        if (error.code === 'LIMIT_FILE_SIZE') {
            return res.status(400).json({
                error: 'File too large',
                message: `File size exceeds the ${upload.limits.fileSize / (1024 * 1024)}MB limit.`
            });
        }
        return res.status(400).json({
            error: 'File upload error',
            message: error.message
        });
    }

    console.error('Unhandled server error:', error);
    res.status(500).json({
        error: 'Internal server error',
        message: error.message || 'Something went wrong on the server.'
    });
});

app.use('/{*any}', (req, res) => {
    res.status(404).json({
        error: 'Not found',
        message: `API endpoint '${req.originalUrl}' not found.`
    });
});

app.listen(PORT, () => {
    console.log(`File upload API running on port ${PORT}`);
    console.log(`Files will be stored in: ${path.resolve(HOSTED_DIR)}`);
    console.log(`Database file: ${path.resolve(DB_FILE)}`);
    console.log('\n--- API Endpoints ---');
    console.log(`POST /api/upload (single file)`);
    console.log(`POST /api/upload-multiple (multiple files)`);
    console.log(`GET /api/files (list all files)`);
    console.log(`GET /api/files/:filename (download file)`);
    console.log(`GET /api/info/:filename (get file info)`);
    console.log(`DELETE /api/files/:filename (delete file)`);
    console.log(`GET /api/health (health check)`);
    console.log('\nRemember to set API_KEY environment variable in your .env file!');
});
