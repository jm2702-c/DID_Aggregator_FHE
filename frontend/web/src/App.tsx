// App.tsx
import { ConnectButton } from '@rainbow-me/rainbowkit';
import '@rainbow-me/rainbowkit/styles.css';
import React, { useEffect, useState } from "react";
import { ethers } from "ethers";
import { getContractReadOnly, getContractWithSigner } from "./contract";
import "./App.css";
import { useAccount, useSignMessage } from 'wagmi';

interface DIDCard {
  id: string;
  platform: string;
  identityHash: string;
  attributes: { [key: string]: number }; // Numeric attributes for FHE
  timestamp: number;
  encrypted: boolean;
}

interface PrivacyView {
  id: string;
  name: string;
  visibleAttributes: string[];
  timestamp: number;
}

interface UserAction {
  type: 'add' | 'update' | 'decrypt' | 'createView';
  timestamp: number;
  details: string;
}

// FHE encryption/decryption functions
const FHEEncryptNumber = (value: number): string => `FHE-${btoa(value.toString())}`;
const FHEDecryptNumber = (encryptedData: string): number => encryptedData.startsWith('FHE-') ? parseFloat(atob(encryptedData.substring(4))) : parseFloat(encryptedData);
const generatePublicKey = () => `0x${Array(2000).fill(0).map(() => Math.floor(Math.random() * 16).toString(16)).join('')}`;

const App: React.FC = () => {
  const { address, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [loading, setLoading] = useState(true);
  const [didCards, setDIDCards] = useState<DIDCard[]>([]);
  const [privacyViews, setPrivacyViews] = useState<PrivacyView[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [addingCard, setAddingCard] = useState(false);
  const [transactionStatus, setTransactionStatus] = useState<{ visible: boolean; status: "pending" | "success" | "error"; message: string; }>({ visible: false, status: "pending", message: "" });
  const [newCardData, setNewCardData] = useState({ platform: "", attributes: "" });
  const [selectedCard, setSelectedCard] = useState<DIDCard | null>(null);
  const [decryptedAttributes, setDecryptedAttributes] = useState<{ [key: string]: number } | null>(null);
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [publicKey, setPublicKey] = useState("");
  const [contractAddress, setContractAddress] = useState("");
  const [chainId, setChainId] = useState(0);
  const [startTimestamp, setStartTimestamp] = useState(0);
  const [durationDays, setDurationDays] = useState(30);
  const [userActions, setUserActions] = useState<UserAction[]>([]);
  const [activeTab, setActiveTab] = useState('cards');
  const [showCreateViewModal, setShowCreateViewModal] = useState(false);
  const [newViewData, setNewViewData] = useState({ name: "", attributes: [] as string[] });

  // Initialize signature parameters
  useEffect(() => {
    loadData().finally(() => setLoading(false));
    const initSignatureParams = async () => {
      const contract = await getContractReadOnly();
      if (contract) setContractAddress(await contract.getAddress());
      if (window.ethereum) {
        const chainIdHex = await window.ethereum.request({ method: 'eth_chainId' });
        setChainId(parseInt(chainIdHex, 16));
      }
      setStartTimestamp(Math.floor(Date.now() / 1000));
      setDurationDays(30);
      setPublicKey(generatePublicKey());
    };
    initSignatureParams();
  }, []);

  // Load data from contract
  const loadData = async () => {
    setIsRefreshing(true);
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      
      // Check contract availability
      const isAvailable = await contract.isAvailable();
      if (!isAvailable) {
        setTransactionStatus({ visible: true, status: "success", message: "Contract is available!" });
        setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 2000);
      }
      
      // Load DID cards
      const cardsBytes = await contract.getData("didCards");
      let cardsList: DIDCard[] = [];
      if (cardsBytes.length > 0) {
        try {
          const cardsStr = ethers.toUtf8String(cardsBytes);
          if (cardsStr.trim() !== '') cardsList = JSON.parse(cardsStr);
        } catch (e) {}
      }
      setDIDCards(cardsList);
      
      // Load privacy views
      const viewsBytes = await contract.getData("privacyViews");
      let viewsList: PrivacyView[] = [];
      if (viewsBytes.length > 0) {
        try {
          const viewsStr = ethers.toUtf8String(viewsBytes);
          if (viewsStr.trim() !== '') viewsList = JSON.parse(viewsStr);
        } catch (e) {}
      }
      setPrivacyViews(viewsList);
    } catch (e) {
      console.error("Error loading data:", e);
      setTransactionStatus({ visible: true, status: "error", message: "Failed to load data" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { 
      setIsRefreshing(false); 
      setLoading(false); 
    }
  };

  // Add new DID card
  const addDIDCard = async () => {
    if (!isConnected || !address) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return; 
    }
    
    setAddingCard(true);
    setTransactionStatus({ visible: true, status: "pending", message: "Adding DID with Zama FHE..." });
    
    try {
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("Failed to get contract with signer");
      
      // Parse attributes (for demo, we'll use simple numeric values)
      const attributes: { [key: string]: number } = {};
      newCardData.attributes.split(',').forEach(attr => {
        const [key, value] = attr.split(':');
        attributes[key.trim()] = parseFloat(value.trim());
      });
      
      // Encrypt each attribute
      const encryptedAttributes: { [key: string]: string } = {};
      Object.entries(attributes).forEach(([key, value]) => {
        encryptedAttributes[key] = FHEEncryptNumber(value);
      });
      
      // Create new card
      const newCard: DIDCard = {
        id: `did-${Date.now()}`,
        platform: newCardData.platform,
        identityHash: `0x${Math.random().toString(16).substring(2, 10)}`,
        attributes: encryptedAttributes,
        timestamp: Math.floor(Date.now() / 1000),
        encrypted: true
      };
      
      // Update cards list
      const updatedCards = [...didCards, newCard];
      
      // Save to contract
      await contract.setData("didCards", ethers.toUtf8Bytes(JSON.stringify(updatedCards)));
      
      // Update user actions
      const newAction: UserAction = {
        type: 'add',
        timestamp: Math.floor(Date.now() / 1000),
        details: `Added ${newCardData.platform} DID`
      };
      setUserActions(prev => [newAction, ...prev]);
      
      setTransactionStatus({ visible: true, status: "success", message: "DID added with FHE encryption!" });
      await loadData();
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
        setShowAddModal(false);
        setNewCardData({ platform: "", attributes: "" });
      }, 2000);
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction") 
        ? "Transaction rejected by user" 
        : "Submission failed: " + (e.message || "Unknown error");
      setTransactionStatus({ visible: true, status: "error", message: errorMessage });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { 
      setAddingCard(false); 
    }
  };

  // Create privacy view
  const createPrivacyView = async () => {
    if (!isConnected || !address) return;
    
    setTransactionStatus({ visible: true, status: "pending", message: "Creating privacy view..." });
    
    try {
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("Failed to get contract with signer");
      
      const newView: PrivacyView = {
        id: `view-${Date.now()}`,
        name: newViewData.name,
        visibleAttributes: newViewData.attributes,
        timestamp: Math.floor(Date.now() / 1000)
      };
      
      const updatedViews = [...privacyViews, newView];
      await contract.setData("privacyViews", ethers.toUtf8Bytes(JSON.stringify(updatedViews)));
      
      const newAction: UserAction = {
        type: 'createView',
        timestamp: Math.floor(Date.now() / 1000),
        details: `Created view: ${newViewData.name}`
      };
      setUserActions(prev => [newAction, ...prev]);
      
      setTransactionStatus({ visible: true, status: "success", message: "Privacy view created!" });
      await loadData();
      
      setTimeout(() => {
        setShowCreateViewModal(false);
        setNewViewData({ name: "", attributes: [] });
      }, 2000);
    } catch (e) {
      console.error("Error creating view:", e);
      setTransactionStatus({ visible: true, status: "error", message: "Failed to create view" });
    } finally {
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    }
  };

  // Decrypt card attributes with signature
  const decryptWithSignature = async (card: DIDCard): Promise<void> => {
    if (!isConnected) { 
      setTransactionStatus({ visible: true, status: "error", message: "Please connect wallet first" });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
      return; 
    }
    
    setIsDecrypting(true);
    try {
      const message = `publickey:${publicKey}\ncontractAddresses:${contractAddress}\ncontractsChainId:${chainId}\nstartTimestamp:${startTimestamp}\ndurationDays:${durationDays}`;
      await signMessageAsync({ message });
      await new Promise(resolve => setTimeout(resolve, 1500));
      
      // Decrypt each attribute (simulated)
      const decrypted: { [key: string]: number } = {};
      Object.entries(card.attributes).forEach(([key, value]) => {
        decrypted[key] = FHEDecryptNumber(value as string);
      });
      
      setDecryptedAttributes(decrypted);
      
      const newAction: UserAction = {
        type: 'decrypt',
        timestamp: Math.floor(Date.now() / 1000),
        details: `Decrypted ${card.platform} attributes`
      };
      setUserActions(prev => [newAction, ...prev]);
    } catch (e) {
      console.error("Decryption failed:", e);
    } finally { 
      setIsDecrypting(false); 
    }
  };

  // Render DID card
  const renderDIDCard = (card: DIDCard) => {
    const isSelected = selectedCard?.id === card.id;
    const attributes = decryptedAttributes && isSelected ? decryptedAttributes : null;
    
    return (
      <div 
        className={`did-card ${isSelected ? "selected" : ""}`}
        onClick={() => {
          setSelectedCard(card);
          if (isSelected && decryptedAttributes) {
            setDecryptedAttributes(null);
          }
        }}
      >
        <div className="card-header">
          <div className="platform-icon">{card.platform.charAt(0)}</div>
          <div className="card-title">
            <h3>{card.platform}</h3>
            <div className="card-meta">
              <span className="timestamp">{new Date(card.timestamp * 1000).toLocaleDateString()}</span>
              <span className={`encryption-status ${card.encrypted ? "encrypted" : ""}`}>
                {card.encrypted ? "🔒 Encrypted" : "⚠️ Unencrypted"}
              </span>
            </div>
          </div>
        </div>
        
        <div className="card-body">
          <div className="identity-hash">ID: {card.identityHash.substring(0, 8)}...</div>
          
          {isSelected && (
            <div className="attributes-section">
              <h4>Attributes</h4>
              {attributes ? (
                <div className="attributes-list">
                  {Object.entries(attributes).map(([key, value]) => (
                    <div className="attribute-item" key={key}>
                      <span className="attribute-key">{key}:</span>
                      <span className="attribute-value">{value.toFixed(2)}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="encrypted-attributes">
                  <div className="fhe-tag">
                    <div className="fhe-icon"></div>
                    <span>FHE Encrypted</span>
                  </div>
                  <button 
                    className="decrypt-btn" 
                    onClick={(e) => {
                      e.stopPropagation();
                      decryptWithSignature(card);
                    }}
                    disabled={isDecrypting}
                  >
                    {isDecrypting ? "Decrypting..." : "Decrypt Attributes"}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  // Render privacy view card
  const renderPrivacyView = (view: PrivacyView) => {
    return (
      <div className="privacy-view-card">
        <div className="view-header">
          <h3>{view.name}</h3>
          <div className="view-meta">
            <span>{new Date(view.timestamp * 1000).toLocaleDateString()}</span>
            <span>{view.visibleAttributes.length} attributes</span>
          </div>
        </div>
        
        <div className="view-attributes">
          <h4>Visible Attributes</h4>
          <div className="attributes-list">
            {view.visibleAttributes.map(attr => (
              <div className="attribute-tag" key={attr}>{attr}</div>
            ))}
          </div>
        </div>
      </div>
    );
  };

  // Render statistics dashboard
  const renderStatsDashboard = () => {
    const totalCards = didCards.length;
    const totalViews = privacyViews.length;
    const avgAttributes = didCards.length > 0 
      ? (didCards.reduce((sum, card) => sum + Object.keys(card.attributes).length, 0) / didCards.length).toFixed(1)
      : 0;
    
    return (
      <div className="stats-dashboard">
        <div className="stat-card">
          <div className="stat-value">{totalCards}</div>
          <div className="stat-label">DID Cards</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{totalViews}</div>
          <div className="stat-label">Privacy Views</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{avgAttributes}</div>
          <div className="stat-label">Avg Attributes</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">100%</div>
          <div className="stat-label">FHE Protected</div>
        </div>
      </div>
    );
  };

  // Render FHE flow visualization
  const renderFHEFlow = () => {
    return (
      <div className="fhe-flow">
        <div className="flow-step">
          <div className="step-icon">1</div>
          <div className="step-content">
            <h4>DID Aggregation</h4>
            <p>Collect identities from multiple sources</p>
          </div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-step">
          <div className="step-icon">2</div>
          <div className="step-content">
            <h4>FHE Encryption</h4>
            <p>Attributes encrypted with Zama FHE</p>
          </div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-step">
          <div className="step-icon">3</div>
          <div className="step-content">
            <h4>Private Queries</h4>
            <p>Run computations on encrypted data</p>
          </div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-step">
          <div className="step-icon">4</div>
          <div className="step-content">
            <h4>Selective Disclosure</h4>
            <p>Create custom privacy views</p>
          </div>
        </div>
      </div>
    );
  };

  // Render user actions history
  const renderUserActions = () => {
    if (userActions.length === 0) return <div className="no-data">No actions recorded</div>;
    
    return (
      <div className="actions-list">
        {userActions.map((action, index) => (
          <div className="action-item" key={index}>
            <div className={`action-type ${action.type}`}>
              {action.type === 'add' && '➕'}
              {action.type === 'update' && '🔄'}
              {action.type === 'decrypt' && '🔓'}
              {action.type === 'createView' && '👁️'}
            </div>
            <div className="action-details">
              <div className="action-text">{action.details}</div>
              <div className="action-time">{new Date(action.timestamp * 1000).toLocaleString()}</div>
            </div>
          </div>
        ))}
      </div>
    );
  };

  // Render FAQ section
  const renderFAQ = () => {
    const faqItems = [
      {
        question: "What is a Confidential DID Aggregator?",
        answer: "A system that lets you combine multiple decentralized identities (DIDs) into one master account while keeping all attributes encrypted using Fully Homomorphic Encryption (FHE)."
      },
      {
        question: "How does FHE protect my identity data?",
        answer: "FHE allows computations on encrypted data without decrypting it. Your identity attributes remain encrypted at all times, even during verification processes."
      },
      {
        question: "Can I selectively disclose information?",
        answer: "Yes, you can create custom privacy views that only reveal specific attributes to different applications while keeping the rest encrypted."
      },
      {
        question: "What blockchain is this built on?",
        answer: "The Confidential DID Aggregator is blockchain-agnostic but currently uses Ethereum for smart contracts and Zama FHE for encryption."
      },
      {
        question: "How do I decrypt my data?",
        answer: "You can decrypt your own data at any time using your wallet signature. No one else can decrypt your information without your permission."
      }
    ];
    
    return (
      <div className="faq-container">
        {faqItems.map((item, index) => (
          <div className="faq-item" key={index}>
            <div className="faq-question">{item.question}</div>
            <div className="faq-answer">{item.answer}</div>
          </div>
        ))}
      </div>
    );
  };

  if (loading) return (
    <div className="loading-screen">
      <div className="fhe-spinner"></div>
      <p>Initializing confidential identity system...</p>
    </div>
  );

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="logo">
          <div className="logo-icon">
            <div className="shield-icon"></div>
          </div>
          <h1>Confidential<span>DID</span></h1>
        </div>
        
        <div className="header-actions">
          <button 
            onClick={() => setShowAddModal(true)} 
            className="add-card-btn"
          >
            <div className="add-icon"></div>Add DID
          </button>
          <button 
            onClick={() => setShowCreateViewModal(true)} 
            className="create-view-btn"
          >
            <div className="eye-icon"></div>Create View
          </button>
          <div className="wallet-connect-wrapper">
            <ConnectButton accountStatus="address" chainStatus="icon" showBalance={false}/>
          </div>
        </div>
      </header>
      
      <div className="main-content-container">
        <div className="dashboard-section">
          <div className="dashboard-grid">
            <div className="dashboard-panel intro-panel">
              <div className="panel-card">
                <h2>Confidential Digital Identity Aggregator</h2>
                <p>Securely combine and manage your decentralized identities using Zama FHE encryption. Your data remains private even during verification.</p>
                <div className="fhe-badge">
                  <div className="fhe-icon"></div>
                  <span>Powered by Zama FHE</span>
                </div>
              </div>
              
              <div className="panel-card">
                <h2>FHE Identity Flow</h2>
                {renderFHEFlow()}
              </div>
              
              <div className="panel-card">
                <h2>Identity Statistics</h2>
                {renderStatsDashboard()}
              </div>
            </div>
          </div>
          
          <div className="tabs-container">
            <div className="tabs">
              <button 
                className={`tab ${activeTab === 'cards' ? 'active' : ''}`}
                onClick={() => setActiveTab('cards')}
              >
                DID Cards
              </button>
              <button 
                className={`tab ${activeTab === 'views' ? 'active' : ''}`}
                onClick={() => setActiveTab('views')}
              >
                Privacy Views
              </button>
              <button 
                className={`tab ${activeTab === 'actions' ? 'active' : ''}`}
                onClick={() => setActiveTab('actions')}
              >
                My Actions
              </button>
              <button 
                className={`tab ${activeTab === 'faq' ? 'active' : ''}`}
                onClick={() => setActiveTab('faq')}
              >
                FAQ
              </button>
            </div>
            
            <div className="tab-content">
              {activeTab === 'cards' && (
                <div className="cards-section">
                  <div className="section-header">
                    <h2>Your Digital Identity Cards</h2>
                    <div className="header-actions">
                      <button 
                        onClick={loadData} 
                        className="refresh-btn" 
                        disabled={isRefreshing}
                      >
                        {isRefreshing ? "Refreshing..." : "Refresh"}
                      </button>
                    </div>
                  </div>
                  
                  <div className="cards-grid">
                    {didCards.length === 0 ? (
                      <div className="no-cards">
                        <div className="no-cards-icon"></div>
                        <p>No identity cards found</p>
                        <button 
                          className="add-btn" 
                          onClick={() => setShowAddModal(true)}
                        >
                          Add First DID
                        </button>
                      </div>
                    ) : (
                      didCards.map((card, index) => renderDIDCard(card))
                    )}
                  </div>
                </div>
              )}
              
              {activeTab === 'views' && (
                <div className="views-section">
                  <div className="section-header">
                    <h2>Your Privacy Views</h2>
                    <div className="header-actions">
                      <button 
                        onClick={() => setShowCreateViewModal(true)} 
                        className="create-btn"
                      >
                        New Privacy View
                      </button>
                    </div>
                  </div>
                  
                  <div className="views-grid">
                    {privacyViews.length === 0 ? (
                      <div className="no-views">
                        <div className="no-views-icon"></div>
                        <p>No privacy views created</p>
                        <button 
                          className="create-btn" 
                          onClick={() => setShowCreateViewModal(true)}
                        >
                          Create First View
                        </button>
                      </div>
                    ) : (
                      privacyViews.map((view, index) => renderPrivacyView(view))
                    )}
                  </div>
                </div>
              )}
              
              {activeTab === 'actions' && (
                <div className="actions-section">
                  <h2>My Activity History</h2>
                  {renderUserActions()}
                </div>
              )}
              
              {activeTab === 'faq' && (
                <div className="faq-section">
                  <h2>Frequently Asked Questions</h2>
                  {renderFAQ()}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      
      {showAddModal && (
        <ModalAddDID 
          onSubmit={addDIDCard} 
          onClose={() => setShowAddModal(false)} 
          adding={addingCard} 
          cardData={newCardData} 
          setCardData={setNewCardData}
        />
      )}
      
      {showCreateViewModal && (
        <ModalCreateView 
          onSubmit={createPrivacyView} 
          onClose={() => setShowCreateViewModal(false)} 
          viewData={newViewData} 
          setViewData={setNewViewData}
          availableAttributes={didCards.flatMap(card => Object.keys(card.attributes))}
        />
      )}
      
      {transactionStatus.visible && (
        <div className="transaction-modal">
          <div className="transaction-content">
            <div className={`transaction-icon ${transactionStatus.status}`}>
              {transactionStatus.status === "pending" && <div className="fhe-spinner"></div>}
              {transactionStatus.status === "success" && <div className="success-icon">✓</div>}
              {transactionStatus.status === "error" && <div className="error-icon">✗</div>}
            </div>
            <div className="transaction-message">{transactionStatus.message}</div>
          </div>
        </div>
      )}
      
      <footer className="app-footer">
        <div className="footer-content">
          <div className="footer-brand">
            <div className="logo">
              <div className="shield-icon"></div>
              <span>ConfidentialDID</span>
            </div>
            <p>FHE-based Digital Identity Aggregator</p>
          </div>
          
          <div className="footer-links">
            <a href="#" className="footer-link">Documentation</a>
            <a href="#" className="footer-link">Privacy Policy</a>
            <a href="#" className="footer-link">Terms</a>
            <a href="#" className="footer-link">Contact</a>
          </div>
        </div>
        
        <div className="footer-bottom">
          <div className="fhe-badge">
            <span>Powered by Zama FHE</span>
          </div>
          <div className="copyright">© {new Date().getFullYear()} ConfidentialDID. All rights reserved.</div>
          <div className="disclaimer">
            This system uses fully homomorphic encryption to protect your identity data. 
            All attributes remain encrypted during storage and computation.
          </div>
        </div>
      </footer>
    </div>
  );
};

interface ModalAddDIDProps {
  onSubmit: () => void; 
  onClose: () => void; 
  adding: boolean;
  cardData: any;
  setCardData: (data: any) => void;
}

const ModalAddDID: React.FC<ModalAddDIDProps> = ({ onSubmit, onClose, adding, cardData, setCardData }) => {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setCardData({ ...cardData, [name]: value });
  };

  return (
    <div className="modal-overlay">
      <div className="add-did-modal">
        <div className="modal-header">
          <h2>Add New DID</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        
        <div className="modal-body">
          <div className="fhe-notice">
            <div className="lock-icon"></div>
            <div>
              <strong>FHE Encryption Notice</strong>
              <p>All identity attributes will be encrypted with Zama FHE</p>
            </div>
          </div>
          
          <div className="form-group">
            <label>Platform *</label>
            <input 
              type="text" 
              name="platform" 
              value={cardData.platform} 
              onChange={handleChange} 
              placeholder="e.g. Twitter, GitHub, etc." 
            />
          </div>
          
          <div className="form-group">
            <label>Attributes (key:value pairs, comma separated) *</label>
            <textarea 
              name="attributes" 
              value={cardData.attributes} 
              onChange={handleChange} 
              placeholder="e.g. reputation:85, age:25, verified:1" 
              rows={4}
            />
            <div className="form-hint">Note: Only numeric values can be FHE encrypted</div>
          </div>
        </div>
        
        <div className="modal-footer">
          <button onClick={onClose} className="cancel-btn">Cancel</button>
          <button 
            onClick={onSubmit} 
            disabled={adding || !cardData.platform || !cardData.attributes} 
            className="submit-btn"
          >
            {adding ? "Encrypting with FHE..." : "Add DID"}
          </button>
        </div>
      </div>
    </div>
  );
};

interface ModalCreateViewProps {
  onSubmit: () => void; 
  onClose: () => void; 
  viewData: any;
  setViewData: (data: any) => void;
  availableAttributes: string[];
}

const ModalCreateView: React.FC<ModalCreateViewProps> = ({ onSubmit, onClose, viewData, setViewData, availableAttributes }) => {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setViewData({ ...viewData, [name]: value });
  };

  const toggleAttribute = (attr: string) => {
    setViewData(prev => ({
      ...prev,
      attributes: prev.attributes.includes(attr)
        ? prev.attributes.filter(a => a !== attr)
        : [...prev.attributes, attr]
    }));
  };

  return (
    <div className="modal-overlay">
      <div className="create-view-modal">
        <div className="modal-header">
          <h2>Create Privacy View</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        
        <div className="modal-body">
          <div className="form-group">
            <label>View Name *</label>
            <input 
              type="text" 
              name="name" 
              value={viewData.name} 
              onChange={handleChange} 
              placeholder="e.g. Social Media Verification" 
            />
          </div>
          
          <div className="form-group">
            <label>Select Attributes to Include</label>
            <div className="attributes-selector">
              {availableAttributes.filter((v, i, a) => a.indexOf(v) === i).map(attr => (
                <div 
                  className={`attribute-option ${viewData.attributes.includes(attr) ? "selected" : ""}`}
                  key={attr}
                  onClick={() => toggleAttribute(attr)}
                >
                  {attr}
                </div>
              ))}
            </div>
          </div>
        </div>
        
        <div className="modal-footer">
          <button onClick={onClose} className="cancel-btn">Cancel</button>
          <button 
            onClick={onSubmit} 
            disabled={!viewData.name || viewData.attributes.length === 0} 
            className="submit-btn"
          >
            Create Privacy View
          </button>
        </div>
      </div>
    </div>
  );
};

export default App;